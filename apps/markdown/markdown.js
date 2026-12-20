// A small Markdown renderer: the common parts of CommonMark, plus GitHub's
// tables, task lists and strikethrough. The source is escaped before any
// markup is added, so a document can't inject HTML or scripts. Raw HTML in
// the document is shown as text.

(() => {

const esc = (s) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

const LIST = /^( *)([-*+]|\d{1,9}[.)])( +|$)/;
const FENCE = /^ {0,3}(`{3,}|~{3,})\s*([^`\s]*)/;
const HEADING = /^ {0,3}(#{1,6})(?:\s+(.*?))?\s*#*\s*$/;
const RULE = /^ {0,3}([-*_])(?: *\1){2,} *$/;
const QUOTE = /^ {0,3}> ?/;
const TABLE_SEP = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;

const slug = (text) =>
  text.toLowerCase().replace(/<[^>]+>/g, "").replace(/&[a-z#0-9]+;/g, "").replace(/[^\p{L}\p{N}\s-]/gu, "").trim().replace(/\s+/g, "-");

// Links open in a new tab, and only to web addresses: a relative link would
// point inside the app's own sandbox, where the document's neighbours aren't.
function link(url, html, title) {
  url = url.trim().replace(/^<|>$/g, "");
  if (/^#/.test(url)) return `<a href="${esc(url)}">${html}</a>`;
  if (/^(https?:|mailto:)/i.test(url)) {
    const t = title ? ` title="${esc(title)}"` : "";
    return `<a href="${esc(url)}"${t} target="_blank" rel="noopener noreferrer">${html}</a>`;
  }
  return `<span class="link" title="${esc(url)}">${html}</span>`;
}

function inline(src) {
  const kept = [];
  const keep = (html) => "\u0000" + (kept.push(html) - 1) + "\u0000";
  let s = src
    .replace(/(`+)([\s\S]*?[^`])\1(?!`)/g, (_, _ticks, code) => keep("<code>" + esc(code.replace(/^ ([\s\S]*) $/, "$1")) + "</code>"))
    .replace(/\\([\\`*_{}[\]()#+\-.!|~<>])/g, (_, c) => keep(esc(c)))
    // the app's sandbox only loads its own files, so images are named, not shown
    .replace(/!\[([^\]]*)\]\(([^)\s]*)(?:\s+"[^"]*")?\)/g, (_, alt) => keep(`<span class="img">${esc(alt || "image")}</span>`))
    .replace(/\[([^\]]+)\]\(([^)\s]*)(?:\s+"([^"]*)")?\)/g, (_, text, url, title) => keep(link(url, inline(text), title)))
    .replace(/<((?:https?:\/\/|mailto:)[^\s>]+)>/g, (_, url) => keep(link(url, esc(url))))
    .replace(/\bhttps?:\/\/[^\s<]*[^\s<.,:;"')\]]/g, (url) => keep(link(url, esc(url))));
  s = esc(s)
    .replace(/\*\*(?=\S)([\s\S]*?\S)\*\*/g, "<strong>$1</strong>")
    .replace(/(^|[^\p{L}\p{N}_])__(?=\S)([\s\S]*?\S)__(?![\p{L}\p{N}_])/gu, "$1<strong>$2</strong>")
    .replace(/\*(?=\S)([\s\S]*?\S)\*/g, "<em>$1</em>")
    .replace(/(^|[^\p{L}\p{N}_])_(?=\S)([\s\S]*?\S)_(?![\p{L}\p{N}_])/gu, "$1<em>$2</em>")
    .replace(/~~(?=\S)([\s\S]*?\S)~~/g, "<del>$1</del>")
    .replace(/ {2,}\n/g, "<br>\n");
  return s.replace(/\u0000(\d+)\u0000/g, (_, i) => kept[i]);
}

const cells = (row) => {
  const r = row.trim().replace(/^\|/, "").replace(/(?<!\\)\|$/, "");
  return r.split(/(?<!\\)\|/).map((c) => c.trim());
};

const startsBlock = (line) => FENCE.test(line) || HEADING.test(line) || RULE.test(line) || QUOTE.test(line) || LIST.test(line);

// tight: the paragraphs of a list item without blank lines between are
// written without <p>, as GitHub does
function blocks(lines, tight = false) {
  const out = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      i++;
      continue;
    }

    let m = FENCE.exec(line);
    if (m) {
      const close = new RegExp("^ {0,3}" + m[1][0] + "{" + m[1].length + ",}\\s*$");
      const code = [];
      for (i++; i < lines.length && !close.test(lines[i]); i++) code.push(lines[i]);
      i++;
      const lang = m[2] ? ` class="language-${esc(m[2])}"` : "";
      out.push(`<pre><code${lang}>${esc(code.join("\n"))}</code></pre>`);
      continue;
    }

    if (/^( {4}|\t)/.test(line)) {
      const code = [];
      while (i < lines.length && (/^( {4}|\t)/.test(lines[i]) || !lines[i].trim())) code.push(lines[i++].replace(/^( {4}|\t)/, ""));
      while (code.length && !code[code.length - 1].trim()) code.pop();
      out.push(`<pre><code>${esc(code.join("\n"))}</code></pre>`);
      continue;
    }

    m = HEADING.exec(line);
    if (m) {
      const n = m[1].length;
      const html = inline(m[2] || "");
      out.push(`<h${n} id="${esc(slug(html))}">${html}</h${n}>`);
      i++;
      continue;
    }

    if (RULE.test(line)) {
      out.push("<hr>");
      i++;
      continue;
    }

    if (QUOTE.test(line)) {
      const inner = [];
      while (i < lines.length && lines[i].trim() && (QUOTE.test(lines[i]) || !startsBlock(lines[i]))) inner.push(lines[i++].replace(QUOTE, ""));
      out.push(`<blockquote>${blocks(inner)}</blockquote>`);
      continue;
    }

    if (LIST.test(line)) {
      i = list(lines, i, out);
      continue;
    }

    if (line.includes("|") && i + 1 < lines.length && TABLE_SEP.test(lines[i + 1]) && lines[i + 1].includes("-")) {
      const head = cells(line);
      const align = cells(lines[i + 1]).map((c) => (c.startsWith(":") && c.endsWith(":") ? "center" : c.endsWith(":") ? "right" : c.startsWith(":") ? "left" : ""));
      const td = (tag, text, k) => `<${tag}${align[k] ? ` style="text-align:${align[k]}"` : ""}>${inline(text.replace(/\\\|/g, "|"))}</${tag}>`;
      let html = "<table><thead><tr>" + head.map((c, k) => td("th", c, k)).join("") + "</tr></thead><tbody>";
      for (i += 2; i < lines.length && lines[i].trim() && lines[i].includes("|"); i++) {
        const row = cells(lines[i]);
        html += "<tr>" + head.map((_, k) => td("td", row[k] ?? "", k)).join("") + "</tr>";
      }
      out.push(html + "</tbody></table>");
      continue;
    }

    // a paragraph, or a heading underlined with === or ---
    const para = [line.replace(/^\s+/, "")];
    for (i++; i < lines.length && lines[i].trim() && !startsBlock(lines[i]); i++) {
      if (/^ {0,3}=+\s*$/.test(lines[i]) || /^ {0,3}-+\s*$/.test(lines[i])) break;
      para.push(lines[i].replace(/^\s+/, ""));
    }
    if (i < lines.length && (/^ {0,3}=+\s*$/.test(lines[i]) || /^ {0,3}-+\s*$/.test(lines[i]))) {
      const n = lines[i].trim()[0] === "=" ? 1 : 2;
      const html = inline(para.join("\n"));
      out.push(`<h${n} id="${esc(slug(html))}">${html}</h${n}>`);
      i++;
      continue;
    }
    const html = inline(para.join("\n"));
    out.push(tight ? html : `<p>${html}</p>`);
  }
  return out.join("\n");
}

function list(lines, i, out) {
  const first = LIST.exec(lines[i]);
  const ordered = /\d/.test(first[2]);
  const indent = first[1].length;
  const items = [];
  let loose = false;
  let blank = false;
  while (i < lines.length) {
    const line = lines[i];
    const m = LIST.exec(line);
    if (m && m[1].length === indent && /\d/.test(m[2]) === ordered) {
      if (blank && items.length) loose = true;
      items.push({ lines: [line.slice(m[0].length)], width: m[0].length || m[1].length + m[2].length + 1 });
      blank = false;
      i++;
      continue;
    }
    if (!line.trim()) {
      blank = true;
      items[items.length - 1].lines.push("");
      i++;
      continue;
    }
    const lead = line.match(/^ */)[0].length;
    if (lead > indent) {
      // a blank line then more text in the same item makes the list loose
      if (blank && !LIST.test(line)) loose = true;
      items[items.length - 1].lines.push(line.slice(Math.min(lead, items[items.length - 1].width)));
      blank = false;
      i++;
      continue;
    }
    if (!blank && !startsBlock(line)) {
      items[items.length - 1].lines.push(line.trim());
      i++;
      continue;
    }
    break;
  }
  const start = ordered && parseInt(first[2], 10) !== 1 ? ` start="${parseInt(first[2], 10)}"` : "";
  const tag = ordered ? "ol" : "ul";
  const html = items.map((it) => {
    while (it.lines.length && !it.lines[it.lines.length - 1].trim()) it.lines.pop();
    const task = /^\[([ xX])\]\s+/.exec(it.lines[0] || "");
    if (task) it.lines[0] = it.lines[0].slice(task[0].length);
    const body = blocks(it.lines, !loose);
    return task ? `<li class="task"><input type="checkbox" disabled${task[1] === " " ? "" : " checked"}> ${body}</li>` : `<li>${body}</li>`;
  });
  out.push(`<${tag}${start}>${html.join("")}</${tag}>`);
  return i;
}

function render(text) {
  return blocks(text.replace(/\r\n?/g, "\n").split("\n").map((l) => l.replace(/^\t+/, (t) => "    ".repeat(t.length))));
}

// a classic script, not a module: in the sandbox, modules would need CORS
window.renderMarkdown = render;
})();
