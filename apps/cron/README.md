# Cron Jobs

See and edit your scheduled tasks (your crontab) in a
[Desktop Ultra](https://github.com/Zayddan/desktop-ultra) window.

Since 0.8, Desktop Ultra has **Scheduled Tasks** built in, which does this and
more. Cron Jobs is no longer in the catalog: it stays here as an example.

- Every task with its schedule in words ("Every weekday at 03:00") and its
  next run.
- Add or edit a task with a few choices (every hour, day, week, month, at
  startup) or any cron expression, with its next runs shown as you type.
- Turn a task off without losing it, run it now to see its output, delete it.
- A **Next Tasks** widget for the desktop.

It edits **your own** crontab (`crontab -e`), not the system's
(`/etc/crontab`, `/etc/cron.d`). Comments and variables in your crontab are
kept as they are. If the crontab changes elsewhere while the app is open, it
refuses to save over it and reloads.

Needs `python3` and cron (`cron` on Debian and Ubuntu, `cronie` on Fedora
and RHEL) on the server.

## Permissions

- `backend`: `backend.py` runs on the server.
- `account`: it runs **as you**, with your whole account rather than kept to
  its own data: it reads and writes your crontab with the `crontab` command
  and runs a task when you click Run. It has your rights, nothing more.
- `dialog`: to confirm before deleting a task.

## How it's made

An example of an app with a backend and a widget:

| File | |
|---|---|
| `manifest.json` | the backend command, permissions, the widget |
| `backend.py` | an HTTP server on a Unix socket: parses the crontab, computes next runs, writes it back with a version check |
| `index.html`, `app.js`, `style.css` | the window and its menus, calling the backend with `du.backend.json` |
| `widget.html` | the widget: a transparent page that reads the same backend |

A task turned off stays in the crontab as a comment starting with
`# (disabled) `. A comment line just above a task is its name.

Read the [app guide](https://github.com/Zayddan/desktop-ultra/blob/main/docs/apps.md)
to write your own.
