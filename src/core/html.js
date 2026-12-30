// Converts plain text with light Markdown into balanced, escaped HTML.
//
// Notesnook sanitizes HTML on the device, but it checks balance first: one
// unclosed or mismatched tag turns the whole note into a code block. So we
// never pass raw HTML through. Every tag below is opened and closed here, and
// all text is escaped before it is placed between tags.

const SAFE_URL = /^https?:\/\/[^\s<>"']+$/i;
const PLACEHOLDER = /\u0000(\d+)\u0000/g;
const MAX_LIST_DEPTH = 6;
const MAX_QUOTE_DEPTH = 4;
// Bigger tables are kept as plain lines: a padded grid can grow far past the
// size of the text it came from.
const MAX_TABLE_COLUMNS = 50;
const MAX_TABLE_CELLS = 2000;
const FENCE = /^(?:`{3,}[^`]*|~{3,}.*)$/;
// A line that starts another block ends a table, even if it holds a pipe.
const BLOCK_START = /^(?:#{1,6}\s|>|```|~~~|[-*+\u2022]\s|\d{1,9}[.)]\s)/;

export const escapeHtml = (value) =>
  String(value).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

const escapeAttr = (value) => escapeHtml(value).replace(/"/g, "&quot;");

export const escapeAttribute = (value) =>
  escapeHtml(value).replace(/"/g, "&quot;").replace(/'/g, "&#39;");

/**
 * Replaces `code` spans with placeholders. A run of backticks is closed by the
 * next run of the same length, as in Markdown. One pass over the runs, so a
 * long line full of backticks stays cheap.
 */
function holdCode(text, hold) {
  const runs = [...text.matchAll(/`+/g)];
  if (runs.length < 2) return text;

  const byLength = new Map();
  for (const run of runs) {
    const size = run[0].length;
    if (!byLength.has(size)) byLength.set(size, { starts: [], next: 0 });
    byLength.get(size).starts.push(run.index);
  }

  let out = "";
  let done = 0;
  for (const run of runs) {
    const size = run[0].length;
    if (run.index < done) continue;
    // An escaped backtick (\`) does not open code.
    let slashes = 0;
    while (text[run.index - 1 - slashes] === "\\") slashes += 1;
    if (slashes % 2) continue;
    const group = byLength.get(size);
    while (group.next < group.starts.length && group.starts[group.next] <= run.index) group.next += 1;
    const end = group.starts[group.next];
    if (end === undefined) continue;
    let code = text.slice(run.index + size, end);
    if (code.length > 2 && code.startsWith(" ") && code.endsWith(" ")) code = code.slice(1, -1);
    out += text.slice(done, run.index) + hold(`<code>${escapeHtml(code)}</code>`);
    done = end + size;
  }
  return out + text.slice(done);
}

// What may sit just before an opening emphasis mark, or just after a closing
// one. Asterisk pairs are lenient; the others need a word boundary, so that
// globs (src/*.js), sums (2 * 3) and names (a_b_c) stay as typed.
const BEFORE_OPEN = /[\s([{"'“‘:\-—*_~\u0000]/;
const WORD = /[\p{L}\p{N}_]/u;
const SPACE = /\s/;
const EMPHASIS_TAGS = { "*1": "em", "_1": "em", "*2": "strong", "_2": "strong", "~2": "del" };

/**
 * Turns *italic*, **bold**, _italic_, __bold__ and ~~struck~~ into tags. It
 * reads the text once and keeps a stack of open marks, so the tags always nest
 * correctly and a mark with no partner stays as typed.
 */
function emphasis(text) {
  const parts = text.split(/(\*+|_+|~+)/);
  if (parts.length === 1) return text;

  const tokens = parts.map((part) => ({ text: part, open: "", close: "" }));
  const stack = [];
  const waiting = { "*": 0, _: 0, "~": 0 };

  for (let i = 1; i < parts.length; i += 2) {
    const run = parts[i];
    const mark = run[0];
    if (run.length > 3 || (mark === "~" && run.length !== 2)) continue;

    const prev = parts[i - 1].slice(-1) || (i > 1 ? parts[i - 2].slice(-1) : "");
    const next = parts[i + 1].slice(0, 1) || (parts[i + 2] ?? "").slice(0, 1);
    const hasPrev = prev !== "" && !SPACE.test(prev);
    const hasNext = next !== "" && !SPACE.test(next);
    let canOpen = hasNext;
    let canClose = hasPrev;
    if (mark === "*" && run.length >= 2) {
      // Two globs in one sentence ("src/**/a and lib/**/b") are not bold.
      // Nor is a power (a**2, 2**n).
      const power = (/[\p{L}\p{N})]/u.test(prev) && /\p{N}/u.test(next)) || (/\p{N}/u.test(prev) && WORD.test(next));
      if (prev === "/" || next === "/" || power) canOpen = canClose = false;
    } else if (mark !== "~") {
      canOpen &&= prev === "" || BEFORE_OPEN.test(prev);
      canClose &&= !WORD.test(next);
      // __init__.py is a file name, not bold.
      if (mark === "_" && next === "." && WORD.test((parts[i + 1] ?? "").slice(1, 2))) canClose = false;
    }

    let left = run.length;
    const token = tokens[i];
    while (canClose && left > 0 && waiting[mark] > 0) {
      let opener = stack.pop();
      // Marks opened after the partner had none of their own: leave them as text.
      while (opener.mark !== mark) {
        waiting[opener.mark] -= 1;
        opener = stack.pop();
      }
      const size = Math.min(2, left, opener.left);
      const tag = EMPHASIS_TAGS[`${mark}${size}`];
      opener.token.open = `<${tag}>${opener.token.open}`;
      opener.token.text = opener.token.text.slice(size);
      token.close += `</${tag}>`;
      token.text = token.text.slice(size);
      opener.left -= size;
      left -= size;
      if (opener.left > 0) stack.push(opener);
      else waiting[mark] -= 1;
    }
    if (canOpen && left > 0) {
      stack.push({ mark, left, token });
      waiting[mark] += 1;
    }
  }
  return tokens.map((t) => t.close + t.text + t.open).join("");
}

const ESCAPED = /\\([\\`*_{}[\]()#+\-.!|~<>])/g;
// An address may contain one level of brackets, as Wikipedia's often do.
const URL_PART = String.raw`(?:[^\s()<>"'\u0000]|\([^\s()<>"'\u0000]*\))`;
const MARKDOWN_LINK = new RegExp(
  String.raw`!?\[([^\[\]\n]*)\]\((https?:\/\/${URL_PART}+)(?:[ \t]+(?:"[^"\n]*"|'[^'\n]*'))?\)`,
  "g",
);
const URL_OR_ESCAPE = new RegExp(String.raw`(https?:\/\/[^\s<>"'\u0000]+)|${ESCAPED.source}`, "g");
const ANGLE_LINK = /<(https?:\/\/[^\s<>"'\u0000]+)>/g;
const BARE_URL = /https?:\/\/[^\s<>"'\u0000]+/g;

/**
 * Escapes text and turns inline Markdown (code, links, images, bare addresses,
 * emphasis and backslash escapes) into HTML. Everything else, including any raw
 * HTML in the input, stays text. Images become links.
 */
export function inlineHtml(value) {
  const slots = [];
  const hold = (html) => `\u0000${slots.push(html) - 1}\u0000`;
  // A held piece can sit inside another one (code inside a link label).
  const restore = (html) => html.replace(PLACEHOLDER, (_, index) => restore(slots[Number(index)]));
  const anchor = (url, label) => hold(`<a href="${escapeAttr(url)}">${label}</a>`);

  let text = holdCode(String(value).replace(/\u0000/g, ""), hold);
  // Inside an address a backslash escape is simply removed, so it stays whole.
  text = text.replace(URL_OR_ESCAPE, (_, url, char) => (url ? url.replace(ESCAPED, "$1") : hold(escapeHtml(char))));

  text = text.replace(MARKDOWN_LINK, (all, label, url) => {
    if (!SAFE_URL.test(url)) return all;
    return anchor(url, label ? emphasis(escapeHtml(label)) : escapeHtml(url));
  });
  text = text.replace(ANGLE_LINK, (all, url) => anchor(url, escapeHtml(url)));
  text = text.replace(BARE_URL, (url, offset, whole) => {
    // Trailing punctuation and closing marks belong to the sentence.
    const marks = whole[offset - 1] === "_" ? /[.,;:!?\]'"*~_]/ : /[.,;:!?\]'"*~]/;
    let end = url.length;
    let spare = url.split(")").length - url.split("(").length;
    while (end > 0) {
      const char = url[end - 1];
      if (char === ")" && spare > 0) spare -= 1;
      else if (!marks.test(char)) break;
      end -= 1;
    }
    const clean = url.slice(0, end);
    if (!SAFE_URL.test(clean)) return url;
    return anchor(clean, escapeHtml(clean)) + url.slice(end);
  });

  return restore(emphasis(escapeHtml(text)));
}

/** Splits one table row on unescaped pipes outside `code`. */
function tableCells(line) {
  const cells = [];
  let cell = "";
  let inCode = false;
  for (let i = 0; i < line.length; i += 1) {
    const char = line[i];
    if (char === "\\" && line[i + 1] === "|") {
      cell += "|";
      i += 1;
    } else if (char === "|" && !inCode) {
      cells.push(cell.trim());
      cell = "";
    } else {
      if (char === "`") inCode = !inCode;
      cell += char;
    }
  }
  cells.push(cell.trim());
  if (cells.length > 1 && cells[0] === "") cells.shift();
  if (cells.length > 1 && cells[cells.length - 1] === "") cells.pop();
  return cells;
}

const isDividerRow = (line) =>
  line.includes("|") && tableCells(line).every((cell) => /^:?-+:?$/.test(cell));

/** Width of a line's leading blank space, with a tab counted as four. */
function indentOf(line) {
  let width = 0;
  for (const char of line) {
    if (char === " ") width += 1;
    else if (char === "\t") width += 4;
    else break;
  }
  return width;
}

/**
 * Converts a note body written in Markdown to HTML: headings, bullet, numbered
 * and task lists (nested, spaced out, and with paragraphs or code inside an
 * item), quotes, fenced code blocks, tables, dividers and paragraphs. Each
 * line of plain text stays on its own line.
 *
 * The tags and classes match what the Notesnook editor reads.
 */
export function toHtml(body) {
  const text = String(body).replace(/\r\n?/g, "\n").replace(/\u0000/g, "");
  return blocks(text.split("\n"), 0) || "<p></p>";
}

function blocks(lines, depth) {
  const out = [];
  const lists = []; // open lists, outermost first: { kind, indent }

  const endItem = () => {
    const list = lists.pop();
    out.push(`</li></${list.kind === "ol" ? "ol" : "ul"}>`);
  };
  // Anything that is not a list item stays inside the items it is indented under.
  const place = (indent) => {
    while (lists.length && indent <= lists[lists.length - 1].indent) endItem();
  };

  const item = (kind, indent, content, { number, checked } = {}) => {
    while (lists.length && indent < lists[lists.length - 1].indent) endItem();
    let top = lists[lists.length - 1];
    // At the same level (or past the depth limit) the item is either the next
    // one in this list, or starts a list of another kind in its place.
    if (top && (indent <= top.indent || lists.length >= MAX_LIST_DEPTH)) {
      if (top.kind === kind) out.push("</li>");
      else endItem();
      top = lists[lists.length - 1];
    }

    const deeper = top && indent > top.indent && lists.length < MAX_LIST_DEPTH;
    if (!top || deeper || top.kind !== kind) {
      if (kind === "check") out.push('<ul class="simple-checklist">');
      else if (kind === "ol") out.push(number !== 1 ? `<ol start="${number}">` : "<ol>");
      else out.push("<ul>");
      lists.push({ kind, indent });
    }

    if (kind === "check") {
      const state = checked ? " checked" : "";
      out.push(`<li class="simple-checklist--item${state}"><p>${inlineHtml(content)}</p>`);
    } else {
      out.push(`<li>${inlineHtml(content)}`);
    }
  };

  let i = 0;
  const listLine = (kind, content, extra) => {
    const indent = indentOf(lines[i]);
    if (!FENCE.test(content)) return item(kind, indent, content, extra);
    item(kind, indent, "", extra);
    // Read the same line again as a fence indented inside the new item.
    lines[i] = " ".repeat(indent + 2) + content;
    i -= 1;
  };

  for (; i < lines.length; i += 1) {
    const raw = lines[i];
    const line = raw.trim();
    // A blank line does not end a list: the next line decides that.
    if (!line) continue;
    const indent = indentOf(raw);
    let match;

    if ((match = /^(`{3,})([^`]*)$/.exec(line) || /^(~{3,})(.*)$/.exec(line))) {
      // Everything up to the closing fence is kept exactly as written. An
      // unclosed fence runs to the end of the note.
      place(indent);
      const [, fence, info] = match;
      // One word after the fence names the language. Anything else is text the
      // writer meant to keep, so it becomes the first line of the block.
      const label = info.trim();
      const language = /^[a-z0-9+#.-]{1,30}$/i.test(label) ? label.toLowerCase() : "";
      const lead = raw.length - raw.trimStart().length;
      const closing = new RegExp(`^${fence[0]}{${fence.length},}$`);
      const code = label && !language ? [label] : [];
      for (i += 1; i < lines.length && !closing.test(lines[i].trim()); i += 1) {
        let kept = 0;
        while (kept < lead && (lines[i][kept] === " " || lines[i][kept] === "\t")) kept += 1;
        code.push(lines[i].slice(kept));
      }
      const attr = language ? ` class="language-${language}"` : "";
      out.push(`<pre${attr}><code>${escapeHtml(code.join("\n"))}</code></pre>`);
    } else if (line.startsWith(">") && depth < MAX_QUOTE_DEPTH) {
      place(indent);
      const inner = [];
      for (; i < lines.length && lines[i].trim().startsWith(">"); i += 1) {
        inner.push(lines[i].trim().replace(/^> ?/, ""));
      }
      i -= 1;
      out.push(`<blockquote>${blocks(inner, depth + 1) || "<p></p>"}</blockquote>`);
    } else if ((match = /^(#{1,6})\s+(.+)$/.exec(line))) {
      place(indent);
      const level = Math.max(2, match[1].length);
      out.push(`<h${level}>${inlineHtml(match[2].replace(/(?<=\s)#+$/, "").trim())}</h${level}>`);
    } else if (/^([-*_])(?:\s*\1){2,}$/.test(line)) {
      place(indent);
      out.push("<hr>");
    } else if (line.includes("|") && i + 1 < lines.length && isDividerRow(lines[i + 1].trim()) &&
      tableCells(line).length === tableCells(lines[i + 1].trim()).length) {
      place(indent);
      const found = [line];
      let end = i + 2;
      for (; end < lines.length; end += 1) {
        const next = lines[end].trim();
        if (!next.includes("|") || BLOCK_START.test(next)) break;
        found.push(next);
      }
      const rows = found.map(tableCells);
      const width = rows.reduce((most, cells) => Math.max(most, cells.length), 0);
      if (width > MAX_TABLE_COLUMNS || width * rows.length > MAX_TABLE_CELLS) {
        for (const kept of [found[0], lines[i + 1].trim(), ...found.slice(1)]) out.push(`<p>${inlineHtml(kept)}</p>`);
      } else {
        // A row with more cells than the header widens the table.
        const row = (cells, tag) =>
          `<tr>${Array.from({ length: width }, (_, n) => `<${tag}><p>${inlineHtml(cells[n] ?? "")}</p></${tag}>`).join("")}</tr>`;
        out.push(`<table><tbody>${rows.map((cells, n) => row(cells, n ? "td" : "th")).join("")}</tbody></table>`);
      }
      i = end - 1;
    } else if ((match = /^(?:[-*+\u2022]|\d{1,9}[.)])\s+\[([ xX])\](?:\s+(.*))?$/.exec(line))) {
      listLine("check", match[2] ?? "", { checked: match[1] !== " " });
    } else if ((match = /^[-*+\u2022]\s+(.+)$/.exec(line))) {
      listLine("ul", match[1]);
    } else if ((match = /^(\d{1,9})[.)]\s+(.+)$/.exec(line))) {
      listLine("ol", match[2], { number: Number(match[1]) });
    } else {
      place(indent);
      out.push(`<p>${inlineHtml(line.replace(/\\$/, ""))}</p>`);
    }
  }
  place(-1);
  return out.join("");
}
