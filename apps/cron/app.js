// Cron Jobs: the window. Everything about the crontab happens in the backend
// (backend.py); this page shows it and sends the whole list back on a change,
// with the version it was loaded at, so it never overwrites a newer crontab.

const du = window.DesktopUltra;
const $ = (s) => document.querySelector(s);
let state = { version: "", items: [], user: "", timezone: "" };
let editing = -1; // index in state.items, or -1 for a new job

const el = (tag, props = {}, ...children) => {
  const e = Object.assign(document.createElement(tag), props);
  for (const c of children) if (c != null) e.append(c);
  return e;
};

function banner(text) {
  $("#banner").hidden = !text;
  $("#banner").textContent = text || "";
}

// day and month names in the user's language: 2023-01-01 was a Sunday
const dayName = (d) => new Intl.DateTimeFormat(du.locale, { weekday: "long", timeZone: "UTC" }).format(Date.UTC(2023, 0, 1 + d));
const monthName = (m, month = "long") => new Intl.DateTimeFormat(du.locale, { month, timeZone: "UTC" }).format(Date.UTC(2023, m - 1, 1));

// the backend answers with codes and values; the words are the window's
function errText(e) {
  if (!e.code) return e.message;
  const args = { ...e.args };
  if (args.reason) args.reason = du.t("errors." + args.reason, args);
  const key = "errors." + e.code;
  const text = du.t(key, args);
  return text === key ? e.message : text;
}

function scheduleText(when, fallback) {
  if (!when) return fallback;
  const v = { ...when };
  if (v.days) v.days = new Intl.ListFormat(du.locale).format(v.days.map(dayName));
  if (v.month) v.month = monthName(v.month);
  return du.t("schedule." + when.key, v);
}
const pad = (n) => String(n).padStart(2, "0");

// Cron runs on the server's clock, which may not be the browser's: times are
// shown as the server reads them. The backend sends them with their offset;
// "wall" holds the server's wall-clock time in its UTC fields.
function serverTime(iso) {
  const m = /^(\d{4})-(\d\d)-(\d\d)T(\d\d):(\d\d)[^Z+-]*(Z|[+-]\d\d:\d\d)?$/.exec(iso);
  const wall = new Date(Date.UTC(+m[1], m[2] - 1, +m[3], +m[4], +m[5]));
  const off = !m[6] || m[6] === "Z" ? 0 : (m[6][0] === "-" ? -1 : 1) * (+m[6].slice(1, 3) * 60 + +m[6].slice(4, 6));
  return { at: new Date(wall - off * 60000), wall, off };
}

// "in 12 min", "today at 03:00", "tomorrow at 03:00", "Friday at 03:00"
function when(iso) {
  const { at, wall, off } = serverTime(iso);
  const mins = Math.round((at - Date.now()) / 60000);
  if (mins < 1) return du.t("when.now");
  if (mins < 60) return du.t("when.inMinutes", { n: mins });
  const now = new Date(Date.now() + off * 60000);
  const day = (d) => Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
  const days = Math.round((day(wall) - day(now)) / 86400000);
  const hm = `${pad(wall.getUTCHours())}:${pad(wall.getUTCMinutes())}`;
  if (days === 0) return du.t("when.today", { at: hm });
  if (days === 1) return du.t("when.tomorrow", { at: hm });
  if (days < 7) return du.t("when.day", { day: dayName(wall.getUTCDay()), at: hm });
  return du.t("when.date", { date: wall.getUTCDate(), month: monthName(wall.getUTCMonth() + 1, "short"), at: hm });
}

async function load() {
  try {
    state = await du.backend.json("jobs");
    banner("");
  } catch (e) {
    banner(errText(e));
  }
  render();
}

// sends the list with one change applied; the backend refuses it if the
// crontab changed in the meantime
async function commit(change) {
  const items = structuredClone(state.items);
  change(items);
  try {
    state = await du.backend.json("jobs", { method: "POST", body: { version: state.version, items } });
    banner("");
    render();
    return true;
  } catch (e) {
    banner(errText(e));
    if (e.code === "changed") {
      const msg = errText(e);
      await load();
      banner(msg);
    }
    return false;
  }
}

function render() {
  const list = $("#list");
  list.replaceChildren();
  const jobs = state.items.map((it, i) => [it, i]).filter(([it]) => it.kind === "job");
  $("#where").textContent = state.user ? du.t("crontabOf", { user: state.user }) : "";
  if (!jobs.length) {
    list.append(el("div", { className: "empty" }, el("p", { textContent: du.t("empty") }), el("button", { className: "primary", textContent: du.t("newTask"), onclick: () => edit(-1) })));
  }
  for (const [job, i] of jobs) {
    const toggle = el("input", { type: "checkbox", checked: job.enabled, title: job.enabled ? du.t("turnOff") : du.t("turnOn") });
    toggle.onchange = () => commit((items) => (items[i].enabled = toggle.checked)).then((ok) => ok || (toggle.checked = !toggle.checked));
    const next = job.enabled ? (job.next[0] ? du.t("next", { when: when(job.next[0]) }) : job.schedule === "@reboot" ? "" : du.t("noRun")) : du.t("off");
    list.append(
      el("div", { className: "job" + (job.enabled ? "" : " off") },
        el("label", { className: "switch" }, toggle, el("span")),
        el("div", { className: "what" },
          el("div", { className: "name", textContent: job.name || job.command }),
          job.name ? el("div", { className: "cmd mono", textContent: job.command, title: job.command }) : null),
        el("div", { className: "when" },
          el("div", { textContent: scheduleText(job.when, job.description), title: job.schedule }),
          el("div", { className: "muted", textContent: next })),
        el("div", { className: "actions" },
          el("button", { textContent: du.t("run"), title: du.t("runTitle"), onclick: () => run(job) }),
          el("button", { textContent: du.t("edit"), onclick: () => edit(i) }),
          el("button", { textContent: du.t("delete"), className: "danger", onclick: () => remove(i) }))));
  }
  menus(jobs);
  const others = state.items.filter((it) => it.kind === "raw" && it.text.trim()).length;
  $("#foot").textContent =
    (state.timezone ? du.t("serverTime", { zone: state.timezone }) + " " : "") + (others ? du.t("otherLines", { count: others }) : "");
}

function menus(jobs) {
  const each = (verb) => jobs.slice(0, 25).map(([job, i]) => ({ id: `${verb}:${i}`, label: job.name || job.command }));
  du.menus.set([
    { label: du.t("menus.file"), items: [{ id: "new", label: du.t("newTaskEllipsis") }] },
    {
      label: du.t("menus.task"),
      items: [
        { label: du.t("runNow"), items: each("run"), disabled: !jobs.length },
        { label: du.t("edit"), items: each("edit"), disabled: !jobs.length },
      ],
    },
    { label: du.t("menus.view"), items: [{ id: "reload", label: du.t("reload") }] },
  ]);
}

du.on("menu", ({ id }) => {
  const [verb, i] = id.split(":");
  if (verb === "new") edit(-1);
  else if (verb === "reload") load();
  else if (verb === "run") run(state.items[Number(i)]);
  else if (verb === "edit") edit(Number(i));
});

async function remove(i) {
  const job = state.items[i];
  if (!(await du.dialog.confirm(du.t("deleteTitle", { name: job.name || job.command }), du.t("deleteText"), du.t("delete")))) return;
  // its name is part of the job: nothing else to remove
  commit((items) => items.splice(i, 1));
}

async function run(job) {
  $("#o-title").textContent = job.name || job.command;
  $("#o-status").textContent = du.t("running");
  $("#o-text").textContent = "";
  $("#output").hidden = false;
  try {
    const r = await du.backend.json("run", { method: "POST", body: { command: job.command } });
    $("#o-status").textContent = r.timedOut ? du.t("timedOut") : r.exitCode === 0 ? du.t("finished") : du.t("failed", { code: r.exitCode });
    $("#o-text").textContent = r.output || du.t("noOutput");
  } catch (e) {
    $("#o-status").textContent = errText(e);
  }
}
$("#o-close").onclick = () => ($("#output").hidden = true);

// ---- the editor ----

function scheduleFromForm() {
  const [h, m] = ($("#f-time").value || "00:00").split(":").map(Number);
  switch ($("#f-preset").value) {
    case "hour": return `${Number($("#f-minute").value) || 0} * * * *`;
    case "day": return `${m} ${h} * * *`;
    case "week": return `${m} ${h} * * ${$("#f-wday").value}`;
    case "month": return `${m} ${h} ${Number($("#f-mday").value) || 1} * *`;
    case "reboot": return "@reboot";
    default: return $("#f-expr").value.trim();
  }
}

function formFromSchedule(s) {
  let m;
  const time = (min, hour) => ($("#f-time").value = `${pad(hour)}:${pad(min)}`);
  if (s === "@reboot") $("#f-preset").value = "reboot";
  else if ((m = /^(\d+) \* \* \* \*$/.exec(s))) ($("#f-preset").value = "hour"), ($("#f-minute").value = m[1]);
  else if ((m = /^(\d+) (\d+) \* \* \*$/.exec(s))) ($("#f-preset").value = "day"), time(m[1], m[2]);
  else if ((m = /^(\d+) (\d+) \* \* ([0-7])$/.exec(s))) ($("#f-preset").value = "week"), time(m[1], m[2]), ($("#f-wday").value = String(Number(m[3]) % 7));
  else if ((m = /^(\d+) (\d+) (\d+) \* \*$/.exec(s))) ($("#f-preset").value = "month"), time(m[1], m[2]), ($("#f-mday").value = m[3]);
  else ($("#f-preset").value = "custom"), ($("#f-expr").value = s);
}

function showFields() {
  const p = $("#f-preset").value;
  for (const l of document.querySelectorAll("#f-when [data-for]")) l.hidden = !l.dataset.for.split(" ").includes(p);
  $("#f-when").hidden = p === "reboot";
  preview();
}

let previewTimer = 0;
function preview() {
  clearTimeout(previewTimer);
  previewTimer = setTimeout(async () => {
    const out = $("#f-preview");
    const s = scheduleFromForm();
    try {
      const r = await du.backend.json("preview?schedule=" + encodeURIComponent(s));
      out.classList.remove("error");
      const said = scheduleText(r.when, r.description);
      out.textContent = r.next.length ? du.t("previewNext", { schedule: said, runs: new Intl.ListFormat(du.locale).format(r.next.map(when)) }) : said + ".";
    } catch (e) {
      out.classList.add("error");
      out.textContent = errText(e);
    }
  }, 200);
}

function hint() {
  // in a crontab, % ends the command and starts its input
  const bare = /(^|[^\\])%/.test($("#f-command").value);
  $("#f-hint").classList.toggle("warn", bare);
  // the app's own texts, with <code> in them
  $("#f-hint").innerHTML = bare ? du.t("hint.percent") : du.t("hint.runs");
}

function edit(i) {
  editing = i;
  const job = i >= 0 ? state.items[i] : { name: "", schedule: "0 3 * * *", command: "" };
  $("#sheet-title").textContent = i >= 0 ? du.t("editTask") : du.t("newTask");
  $("#f-name").value = job.name;
  $("#f-command").value = job.command;
  $("#f-error").hidden = true;
  formFromSchedule(job.schedule);
  showFields();
  hint();
  $("#sheet").hidden = false;
  $("#f-name").focus();
}

$("#form").onsubmit = async (e) => {
  e.preventDefault();
  const job = { kind: "job", name: $("#f-name").value.trim(), schedule: scheduleFromForm(), command: $("#f-command").value.trim(), enabled: true };
  $("#f-save").disabled = true;
  const ok = await commit((items) => {
    if (editing >= 0) items[editing] = { ...job, enabled: items[editing].enabled };
    else items.push(job);
  });
  $("#f-save").disabled = false;
  if (ok) $("#sheet").hidden = true;
  else {
    $("#f-error").hidden = false;
    $("#f-error").textContent = $("#banner").textContent;
  }
};
$("#f-cancel").onclick = () => ($("#sheet").hidden = true);
for (const id of ["#f-preset", "#f-time", "#f-wday", "#f-mday", "#f-minute", "#f-expr"]) $(id).addEventListener("input", id === "#f-preset" ? showFields : preview);
$("#f-command").addEventListener("input", hint);
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") $("#sheet").hidden = $("#output").hidden = true;
});
$("#new").onclick = () => edit(-1);
$("#reload").onclick = load;

(async () => {
  await du.i18n.load();
  for (const o of $("#f-wday").options) o.textContent = dayName(Number(o.value));
  load();
})();
// keeps "in 12 min" true; the list itself only changes when you change it
setInterval(() => $("#sheet").hidden && $("#output").hidden && load(), 60000);
