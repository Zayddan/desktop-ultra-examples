// Markdown: an editor with a live preview.
//
// It asks for no file permission. It reads the file it was opened with
// ("Open With" in Files), and the files the user picks in the desktop's file
// picker. To save, it writes where the user chose: the first time a file is
// saved, the picker opens on it, and after that the app may write it again
// until the window is closed.

const du = window.DesktopUltra;
const $ = (s) => document.querySelector(s);
const editor = $("#editor");
const preview = $("#preview");

const doc = { path: "", saved: "" };
const name = () => (doc.path ? doc.path.slice(doc.path.lastIndexOf("/") + 1) : "Untitled.md");
const folder = () => (doc.path ? doc.path.slice(0, doc.path.lastIndexOf("/")) || "/" : undefined);
const dirty = () => editor.value !== doc.saved;

function status(text, error = false) {
  const el = $("#status");
  el.textContent = text;
  el.classList.toggle("error", error);
}

function counts() {
  const words = (editor.value.match(/[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu) || []).length;
  status(`${words} ${words === 1 ? "word" : "words"}${dirty() ? " · Edited" : ""}`);
}

function title() {
  du.app.setTitle(name() + (dirty() ? " — Edited" : ""));
}

let pending = 0;
function update() {
  cancelAnimationFrame(pending);
  pending = requestAnimationFrame(() => {
    preview.innerHTML = editor.value.trim() ? window.renderMarkdown(editor.value) : '<p class="empty">The preview appears here.</p>';
    counts();
    title();
  });
}

function load(path, text) {
  doc.path = path;
  doc.saved = text;
  editor.value = text;
  editor.setSelectionRange(0, 0);
  editor.scrollTop = 0;
  update();
}

async function discardOk() {
  if (!dirty()) return true;
  return du.dialog.confirm(`Discard your changes to “${name()}”?`, "They haven't been saved.", "Discard");
}

async function open() {
  if (!(await discardOk())) return;
  const path = await du.dialog.open({ title: "Open", directory: folder(), extensions: ["md", "markdown", "txt"] });
  if (!path) return;
  try {
    load(path, await du.fs.read(path));
  } catch (e) {
    status(e.message, true);
  }
}

async function save(as = false) {
  const text = editor.value;
  let dest = as ? "" : doc.path;
  if (dest) {
    try {
      await du.fs.write(dest, text);
      return saved(dest, text);
    } catch (e) {
      // the desktop asked the user, who kept the version on disk
      if (e.message.startsWith("not saved:")) return status("Not saved: the file changed on disk. Open it again to see the other version.", true);
      // not chosen in the picker yet: ask below
      if (!e.message.includes('"fs.write"')) return status(e.message, true);
    }
  }
  dest = await du.dialog.save({ title: as ? "Save As" : "Save", directory: folder(), name: name() });
  if (!dest) return;
  try {
    await du.fs.write(dest, text);
    saved(dest, text);
  } catch (e) {
    status(e.message, true);
  }
}

function saved(path, text) {
  doc.path = path;
  doc.saved = text;
  update();
  status("Saved");
  setTimeout(counts, 1500);
}

// wraps the selection in a Markdown marker, or removes it
function wrap(before, after = before) {
  const { selectionStart: a, selectionEnd: b, value } = editor;
  const sel = value.slice(a, b);
  const has = value.slice(a - before.length, a) === before && value.slice(b, b + after.length) === after;
  editor.focus();
  if (has) {
    editor.setSelectionRange(a - before.length, b + after.length);
    document.execCommand("insertText", false, sel);
    editor.setSelectionRange(a - before.length, b - before.length);
  } else {
    document.execCommand("insertText", false, before + sel + after);
    editor.setSelectionRange(a + before.length, b + before.length);
  }
}

function setView(v) {
  document.body.dataset.view = v;
  for (const b of document.querySelectorAll(".views button")) b.classList.toggle("on", b.dataset.view === v);
  if (v !== "preview") editor.focus();
  menus();
}

async function newDoc() {
  if (await discardOk()) load("", "");
}

// the menu bar shows these while the window is in front; the keys in "hint"
// are handled by the keydown listener below
function menus() {
  const view = document.body.dataset.view;
  du.menus.set([
    {
      label: "File",
      items: [
        { id: "new", label: "New" },
        { id: "open", label: "Open…", hint: "Ctrl O" },
        "-",
        { id: "save", label: "Save", hint: "Ctrl S" },
        { id: "save-as", label: "Save As…", hint: "Ctrl Shift S" },
      ],
    },
    {
      label: "Format",
      items: [
        { id: "bold", label: "Bold", hint: "Ctrl B" },
        { id: "italic", label: "Italic", hint: "Ctrl I" },
        { id: "link", label: "Link", hint: "Ctrl K" },
      ],
    },
    {
      label: "View",
      items: [
        { id: "view-edit", label: "Editor Only", checked: view === "edit" },
        { id: "view-split", label: "Editor and Preview", checked: view === "split" },
        { id: "view-preview", label: "Preview Only", checked: view === "preview" },
      ],
    },
  ]);
}

du.on("menu", ({ id }) => {
  const act = {
    new: newDoc,
    open,
    save: () => save(),
    "save-as": () => save(true),
    bold: () => wrap("**"),
    italic: () => wrap("*"),
    link: () => wrap("[", "](https://)"),
    "view-edit": () => setView("edit"),
    "view-split": () => setView("split"),
    "view-preview": () => setView("preview"),
  }[id];
  act?.();
});

editor.addEventListener("input", update);
editor.addEventListener("scroll", () => {
  const max = editor.scrollHeight - editor.clientHeight;
  preview.scrollTop = max > 0 ? (editor.scrollTop / max) * (preview.scrollHeight - preview.clientHeight) : 0;
});
editor.addEventListener("keydown", (e) => {
  if (e.key === "Tab" && !e.ctrlKey && !e.metaKey && !e.altKey) {
    e.preventDefault();
    document.execCommand("insertText", false, "  ");
  }
});
document.addEventListener("keydown", (e) => {
  if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
  const k = e.key.toLowerCase();
  const act = { s: () => save(e.shiftKey), o: open, b: () => wrap("**"), i: () => wrap("*"), k: () => wrap("[", "](https://)") }[k];
  if (act && !(e.shiftKey && k !== "s")) {
    e.preventDefault();
    act();
  }
});
$("#open").onclick = open;
$("#save").onclick = () => save();
for (const b of document.querySelectorAll(".views button")) b.onclick = () => setView(b.dataset.view);

(async () => {
  setView("split");
  update();
  const { file } = await du.app.args(); // set when opened with "Open With"
  if (file) {
    try {
      load(file, await du.fs.read(file));
    } catch (e) {
      status(e.message, true);
    }
  }
})();
