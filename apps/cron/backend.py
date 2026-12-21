#!/usr/bin/env python3
"""Backend of Cron Jobs: reads and writes the user's crontab with the
`crontab` command, and works out when each job runs next.

Desktop Ultra starts it on demand, as the signed-in user, and talks to it in
HTTP over the Unix socket $DU_APP_SOCKET. Only the app's own interface can
reach it. Standard library only, Python 3.7 and later.

  GET  /jobs               the crontab, parsed, and its version
  POST /jobs               {"version", "items"}: writes the crontab back
  GET  /preview?schedule=  what a schedule means, and its next runs
  POST /run                {"command"}: runs a command now, the way cron would
"""
import calendar
import datetime
import hashlib
import json
import os
import pwd
import re
import shutil
import socketserver
import subprocess
from http.server import BaseHTTPRequestHandler
from urllib.parse import parse_qs, urlparse

# A job turned off in the app stays in the crontab, behind this prefix, so
# it can be turned on again.
OFF = "# (disabled) "

MACROS = {
    "@yearly": "0 0 1 1 *", "@annually": "0 0 1 1 *", "@monthly": "0 0 1 * *",
    "@weekly": "0 0 * * 0", "@daily": "0 0 * * *", "@midnight": "0 0 * * *",
    "@hourly": "0 * * * *",
}
MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"]
DAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"]
DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]
# minute, hour, day of month, month, day of week (0 and 7 are Sunday)
FIELDS = [(0, 59, None), (0, 23, None), (1, 31, None), (1, 12, MONTHS), (0, 7, DAYS)]

JOB = re.compile(r"^\s*(@[a-z]+|\S+\s+\S+\s+\S+\s+\S+\s+\S+)\s+(\S.*)$")
ENV = re.compile(r"^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$")


# Messages stay in English; code and args let the window say them in the
# user's language (locales/*.json, "errors").
class Problem(Exception):
    def __init__(self, message, status=400, code=None, args=None):
        super().__init__(message)
        self.status = status
        self.code = code
        self.args_ = args or {}


class BadSchedule(ValueError):
    def __init__(self, message, code, **args):
        super().__init__(message)
        self.code = code
        self.args_ = args


# ---- schedules ----

def parse_field(text, lo, hi, names):
    values = set()
    for part in text.lower().split(","):
        step = 1
        if "/" in part:
            part, s = part.split("/", 1)
            if not s.isdigit() or int(s) == 0:
                raise BadSchedule("bad step: " + s, "bad_step", value=s)
            step = int(s)

        def num(v):
            if names and v in names:
                return names.index(v) + (1 if names is MONTHS else 0)
            if not v.isdigit():
                raise BadSchedule("not a number: " + v, "not_number", value=v)
            return int(v)

        if part == "*":
            a, b = lo, hi
        elif "-" in part:
            a, b = (num(v) for v in part.split("-", 1))
        else:
            a = num(part)
            b = hi if step > 1 else a
        if not (lo <= a <= hi and lo <= b <= hi and a <= b):
            raise BadSchedule("{} is outside {}-{}".format(part, lo, hi), "out_of_range", value=part, lo=lo, hi=hi)
        values.update(range(a, b + 1, step))
    return values


def parse_schedule(text):
    """Returns the five sets, and whether the day of month and day of week
    fields were restricted (cron runs on either one then)."""
    text = text.strip()
    if text.lower() == "@reboot":
        return None
    expr = MACROS.get(text.lower(), text)
    parts = expr.split()
    if len(parts) != 5:
        raise BadSchedule("a schedule has 5 fields: minute hour day month weekday", "five_fields")
    sets = []
    for part, (lo, hi, names) in zip(parts, FIELDS):
        sets.append(parse_field(part, lo, hi, names))
    if 7 in sets[4]:
        sets[4] = (sets[4] - {7}) | {0}
    return sets, not parts[2].startswith("*"), not parts[4].startswith("*")


def next_runs(text, count, after=None):
    parsed = parse_schedule(text)
    if parsed is None:
        return []
    (minutes, hours, mdays, months, wdays), dom, dow = parsed
    now = after or datetime.datetime.now().astimezone()
    start = now.replace(second=0, microsecond=0) + datetime.timedelta(minutes=1)
    runs = []
    day = start.date()
    # 4 years and a day covers a 29 February schedule
    for _ in range(366 * 4 + 1):
        if day.month in months:
            in_month, in_week = day.day in mdays, (day.weekday() + 1) % 7 in wdays
            if (in_month or in_week) if (dom and dow) else (in_month and in_week):
                for h in sorted(hours):
                    for m in sorted(minutes):
                        t = datetime.datetime(day.year, day.month, day.day, h, m).astimezone()
                        if t >= start:
                            runs.append(t.isoformat())
                            if len(runs) == count:
                                return runs
        day += datetime.timedelta(days=1)
    return runs


def schedule_parts(text):
    """The common shapes as a key and values, for the window to put in words;
    the next runs tell the rest."""
    t = text.strip().lower()
    if t == "@reboot":
        return {"key": "reboot"}
    parts = MACROS.get(t, t).split()
    if len(parts) != 5:
        return {"key": "custom"}
    mi, ho, dm, mo, dw = parts
    at = "{:02d}:{:02d}".format(int(ho), int(mi)) if mi.isdigit() and ho.isdigit() else None
    if parts == ["*"] * 5:
        return {"key": "everyMinute"}
    m = re.fullmatch(r"\*/(\d+)", mi)
    if m and parts[1:] == ["*"] * 4:
        return {"key": "everyMinutes", "count": int(m.group(1))}
    if mi.isdigit() and parts[1:] == ["*"] * 4:
        return {"key": "hourlyAt", "minute": int(mi)} if int(mi) else {"key": "hourly"}
    m = re.fullmatch(r"\*/(\d+)", ho)
    if mi.isdigit() and m and (dm, mo, dw) == ("*", "*", "*"):
        return {"key": "everyHours", "count": int(m.group(1)), "minute": int(mi)}
    if at and (dm, mo, dw) == ("*", "*", "*"):
        return {"key": "daily", "at": at}
    if at and dm == "*" and mo == "*":
        try:
            days = parse_field(dw, 0, 7, DAYS)
        except ValueError:
            return {"key": "custom"}
        if 7 in days:
            days = (days - {7}) | {0}
        days = sorted(days)
        if days == [1, 2, 3, 4, 5]:
            return {"key": "weekdays", "at": at}
        if days == [0, 6]:
            return {"key": "weekends", "at": at}
        return {"key": "weekly", "days": days, "at": at}
    if at and dm.isdigit() and mo == "*" and dw == "*":
        return {"key": "monthly", "day": int(dm), "at": at}
    if at and dm.isdigit() and mo.isdigit() and dw == "*" and 1 <= int(mo) <= 12:
        return {"key": "yearly", "month": int(mo), "day": int(dm), "at": at}
    return {"key": "custom"}


ENGLISH = {
    "reboot": "When the server starts", "custom": "Custom schedule", "everyMinute": "Every minute",
    "everyMinutes": "Every {count} minutes", "hourly": "Every hour", "hourlyAt": "Every hour, at {minute} past",
    "everyHours": "Every {count} hours, at {minute} past", "daily": "Every day at {at}",
    "weekdays": "Every weekday at {at}", "weekends": "Every weekend at {at}", "weekly": "Every {days} at {at}",
    "monthly": "Every month on day {day} at {at}", "yearly": "Every year on {month} {day} at {at}",
}


def describe(text):
    """The schedule in English, for anything that reads the JSON without the window."""
    p = schedule_parts(text)
    v = dict(p)
    if "days" in v:
        v["days"] = ", ".join(DAY_NAMES[d] for d in v["days"])
    if "month" in v:
        v["month"] = calendar.month_name[v["month"]]
    return ENGLISH[p["key"]].format(**v)


# ---- the crontab ----

def crontab_cmd():
    path = shutil.which("crontab")
    if not path:
        raise Problem("crontab isn't installed on this server (the cron or cronie package).", 503, "no_crontab")
    return path


def read_crontab():
    r = subprocess.run([crontab_cmd(), "-l"], stdout=subprocess.PIPE, stderr=subprocess.PIPE, universal_newlines=True)
    if r.returncode != 0:
        if "no crontab" in r.stderr.lower():
            return ""
        raise Problem(r.stderr.strip() or "crontab -l failed", 500)
    return r.stdout


def version(text):
    return hashlib.sha256(text.encode()).hexdigest()[:16]


def job_of(line):
    """(schedule, command) when the line is a job, else None."""
    if ENV.match(line):
        return None
    m = JOB.match(line)
    if not m:
        return None
    try:
        parse_schedule(m.group(1))
    except ValueError:
        return None
    return m.group(1), m.group(2)


def parse_crontab(text):
    """Jobs (enabled or turned off), and every other line kept as written.
    A comment just above a job, on its own, is the job's name."""
    items = []
    lines = text.split("\n")
    if lines and lines[-1] == "":
        lines.pop()
    for i, line in enumerate(lines):
        off = line.startswith(OFF)
        job = job_of(line[len(OFF):] if off else line)
        if job:
            name = ""
            prev = items[-1] if items else None
            # not a block of comments, nor a job someone commented out
            if (prev and prev["kind"] == "raw" and re.match(r"^#\s*\S", prev["text"])
                    and not job_of(re.sub(r"^#\s*", "", prev["text"]))
                    and (len(items) < 2 or items[-2]["kind"] != "raw" or not items[-2]["text"].startswith("#"))):
                name = re.sub(r"^#\s*", "", items.pop()["text"]).strip()
            items.append({"kind": "job", "name": name, "schedule": job[0], "command": job[1], "enabled": not off})
        else:
            items.append({"kind": "raw", "text": line})
    return items


def single_line(value, what):
    if not isinstance(value, str) or "\n" in value or "\r" in value:
        raise Problem(what + " must be one line of text", code="one_line")
    return value


def write_items(items):
    if not isinstance(items, list):
        raise Problem("items expected")
    out = []
    for it in items:
        if not isinstance(it, dict):
            raise Problem("bad item")
        if it.get("kind") == "raw":
            out.append(single_line(it.get("text", ""), "A line"))
            continue
        schedule = single_line(it.get("schedule", ""), "The schedule").strip()
        command = single_line(it.get("command", ""), "The command").strip()
        name = single_line(it.get("name", ""), "The name").strip()
        try:
            parse_schedule(schedule)
        except ValueError as e:
            raise Problem("Schedule “{}”: {}".format(schedule, e), code="bad_schedule",
                          args=dict(e.args_, schedule=schedule, reason=e.code))
        if not command:
            raise Problem("A job needs a command", code="no_command")
        if name:
            out.append("# " + name)
        out.append(("" if it.get("enabled", True) else OFF) + schedule + " " + command)
    text = "\n".join(out) + "\n"
    r = subprocess.run([crontab_cmd(), "-"], input=text, stdout=subprocess.PIPE, stderr=subprocess.PIPE, universal_newlines=True)
    if r.returncode != 0:
        raise Problem(r.stderr.strip() or "crontab refused it")


def jobs_response():
    text = read_crontab()
    items = parse_crontab(text)
    for it in items:
        if it["kind"] == "job":
            it["description"] = describe(it["schedule"])
            it["when"] = schedule_parts(it["schedule"])
            it["next"] = next_runs(it["schedule"], 3) if it["enabled"] else []
    return {
        "version": version(text),
        "items": items,
        "user": pwd.getpwuid(os.getuid()).pw_name,
        "timezone": datetime.datetime.now().astimezone().tzname(),
    }


# ---- running a job now ----

def split_percent(command):
    """In a crontab, an unescaped % ends the command; what follows is its
    input, one line per further %."""
    parts, cur, i = [], "", 0
    while i < len(command):
        c = command[i]
        if c == "\\" and command[i + 1:i + 2] == "%":
            cur += "%"
            i += 2
            continue
        if c == "%":
            parts.append(cur)
            cur = ""
        else:
            cur += c
        i += 1
    parts.append(cur)
    return parts[0], "\n".join(parts[1:]) + ("\n" if len(parts) > 1 else "")


def run_now(command):
    command = single_line(command, "The command").strip()
    if not command:
        raise Problem("No command", code="no_command")
    user = pwd.getpwuid(os.getuid())
    # the environment cron gives a job, plus the crontab's own variables
    env = {"HOME": user.pw_dir, "LOGNAME": user.pw_name, "USER": user.pw_name,
           "SHELL": "/bin/sh", "PATH": "/usr/bin:/bin", "LANG": os.environ.get("LANG", "C.UTF-8")}
    for it in parse_crontab(read_crontab()):
        m = ENV.match(it.get("text", "")) if it["kind"] == "raw" else None
        if m:
            env[m.group(1)] = m.group(2).strip().strip("\"'")
    cmd, stdin = split_percent(command)
    try:
        r = subprocess.run([env["SHELL"], "-c", cmd], input=stdin.encode(), cwd=user.pw_dir, env=env,
                           stdout=subprocess.PIPE, stderr=subprocess.STDOUT, timeout=120)
        out, code, timed_out = r.stdout, r.returncode, False
    except subprocess.TimeoutExpired as e:
        out, code, timed_out = e.output or b"", None, True
    text = out[-65536:].decode("utf-8", "replace")
    return {"exitCode": code, "output": text, "timedOut": timed_out}


# ---- HTTP ----

class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        self.handle_request("GET")

    def do_POST(self):
        self.handle_request("POST")

    def handle_request(self, method):
        url = urlparse(self.path)
        try:
            if method == "GET" and url.path == "/jobs":
                return self.reply(200, jobs_response())
            if method == "GET" and url.path == "/preview":
                schedule = parse_qs(url.query).get("schedule", [""])[0][:200]
                try:
                    runs = next_runs(schedule, 3)
                except ValueError as e:
                    raise Problem(str(e), code=getattr(e, "code", None), args=getattr(e, "args_", None))
                return self.reply(200, {"description": describe(schedule), "when": schedule_parts(schedule), "next": runs})
            if method == "POST" and url.path == "/jobs":
                body = self.body()
                if version(read_crontab()) != body.get("version"):
                    raise Problem("Your crontab changed since it was loaded (in another window or by a program). "
                                  "Nothing was saved: reload to see it.", 409, "changed")
                write_items(body.get("items"))
                return self.reply(200, jobs_response())
            if method == "POST" and url.path == "/run":
                return self.reply(200, run_now(self.body().get("command", "")))
            self.reply(404, {"error": "not found"})
        except Problem as e:
            self.reply(e.status, {"error": str(e), "code": e.code, "args": e.args_})
        except Exception as e:  # shown in the app rather than a bare 500
            self.reply(500, {"error": "{}: {}".format(type(e).__name__, e)})

    def body(self):
        n = int(self.headers.get("Content-Length") or 0)
        if n > 1 << 20:
            raise Problem("request too large", 413)
        try:
            data = json.loads(self.rfile.read(n) or b"{}")
        except ValueError:
            raise Problem("JSON expected")
        if not isinstance(data, dict):
            raise Problem("JSON object expected")
        return data

    def reply(self, status, data):
        body = json.dumps(data).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def address_string(self):  # a Unix socket has no client address
        return "desktop"


class Server(socketserver.ThreadingMixIn, socketserver.UnixStreamServer):
    daemon_threads = True


if __name__ == "__main__":
    sock = os.environ["DU_APP_SOCKET"]
    with Server(sock, Handler) as server:
        os.chmod(sock, 0o600)
        server.serve_forever()
