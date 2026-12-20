# Markdown

Write Markdown with a live preview, in a [Desktop Ultra](https://github.com/Zayddan/desktop-ultra) window.

- **Open With → Markdown** on any `.md` file, or **Open…** in the app.
- Edit, Split or Preview views. Ctrl+S saves, Ctrl+Shift+S saves as,
  Ctrl+B / Ctrl+I / Ctrl+K add bold, italic and a link.
- Headings, lists, task lists, quotes, code, tables, links. Images are named
  rather than shown, and raw HTML is shown as text.

## Permissions

Only `dialog`, to ask before discarding unsaved changes.

Markdown has **no access to your files**: it reads the file you opened it
with and the files you pick, and writes only where you choose. The first time
you save a file, the file picker opens on it: confirm, and the app may save
it again until you close the window.

## How it's made

An example of an app without a backend, in plain JavaScript:

| File | |
|---|---|
| `manifest.json` | name, icon, permissions, and `opens` for `.md` files |
| `index.html` | the window, loading the SDK (`du-app.js`) |
| `app.js` | opening, saving, the editor and its menus (`du.app.args`, `du.fs`, `du.dialog`, `du.menus`) |
| `markdown.js` | the renderer: escapes everything before adding markup |
| `style.css` | light and dark themes, following the desktop |

Read the [app guide](https://github.com/Zayddan/desktop-ultra/blob/main/docs/apps.md)
to write your own.
