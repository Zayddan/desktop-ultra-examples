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
const name = () => (doc.path ? doc.path.slice(doc.path.lastIndexOf("/") + 1) : du.t("untitled"));
const folder = () => (doc.path ? doc.path.slice(0, doc.path.lastIndexOf("/")) || "/" : undefined);
const dirty = () => editor.value !== doc.saved;

function status(text, error = false) {
  const el = $("#status");
  el.textContent = text;
  el.classList.toggle("error", error);
}

function counts() {
  const words = (editor.value.match(/[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu) || []).length;
  status(du.t("words", { count: words }) + (dirty() ? " · " + du.t("edited") : ""));
}

function title() {
  du.app.setTitle(name() + (dirty() ? " — " + du.t("edited") : ""));
}

let pending = 0;
function update() {
  cancelAnimationFrame(pending);
  pending = requestAnimationFrame(() => {
    preview.innerHTML = editor.value.trim() ? window.renderMarkdown(editor.value) : `<p class="empty">${du.t("previewEmpty")}</p>`;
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
  return du.dialog.confirm(du.t("discard.title", { name: name() }), du.t("discard.text"), du.t("discard.button"));
}

async function open() {
  if (!(await discardOk())) return;
  const path = await du.dialog.open({ title: du.t("open"), directory: folder(), extensions: ["md", "markdown", "txt"] });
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
      if (e.message.startsWith("not saved:")) return status(du.t("changedOnDisk"), true);
      // not chosen in the picker yet: ask below
      if (!e.message.includes('"fs.write"')) return status(e.message, true);
    }
  }
  dest = await du.dialog.save({ title: as ? du.t("saveAs") : du.t("save"), directory: folder(), name: name() });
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
  status(du.t("saved"));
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
      label: du.t("menus.file"),
      items: [
        { id: "new", label: du.t("new") },
        { id: "open", label: du.t("openEllipsis"), hint: "Ctrl O" },
        "-",
        { id: "save", label: du.t("save"), hint: "Ctrl S" },
        { id: "save-as", label: du.t("saveAsEllipsis"), hint: "Ctrl Shift S" },
      ],
    },
    {
      label: du.t("menus.format"),
      items: [
        { id: "bold", label: du.t("bold"), hint: "Ctrl B" },
        { id: "italic", label: du.t("italic"), hint: "Ctrl I" },
        { id: "link", label: du.t("link"), hint: "Ctrl K" },
      ],
    },
    {
      label: du.t("menus.view"),
      items: [
        { id: "view-edit", label: du.t("view.editOnly"), checked: view === "edit" },
        { id: "view-split", label: du.t("view.both"), checked: view === "split" },
        { id: "view-preview", label: du.t("view.previewOnly"), checked: view === "preview" },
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
  await du.i18n.load();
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
