import assert from "node:assert/strict";
import { test } from "./harness.mjs";
import { toHtml } from "../src/core/html.js";
import { MAX_BODY_LENGTH } from "../src/core/notesnook.js";

const VOID = new Set(["hr", "br"]);

export function assertBalanced(html) {
  const stack = [];
  for (const [whole, name] of html.matchAll(/<\/?([a-z0-9]+)(?:\s[^>]*)?>/gi)) {
    if (VOID.has(name)) continue;
    if (whole[1] === "/") assert.equal(stack.pop(), name, `</${name}> matches in ${html.slice(0, 300)}`);
    else stack.push(name);
  }
  assert.deepEqual(stack, [], `every tag is closed in ${html.slice(0, 300)}`);
  assert.doesNotMatch(html, /\u0000/);
}

const is = (input, expected) => {
  assert.equal(toHtml(input), expected);
  assertBalanced(expected);
};

test("format: a code block keeps indentation, # comments and markup as written", () => {
  is(
    "```bash\n# install\n  npm i\n\n**not bold** <b>\n```",
    '<pre class="language-bash"><code># install\n  npm i\n\n**not bold** &lt;b&gt;</code></pre>',
  );
});

test("format: fences may be tildes, longer, indented or left open", () => {
  is("~~~\na\n~~~", "<pre><code>a</code></pre>");
  is("````md\n```\nx\n```\n````", '<pre class="language-md"><code>```\nx\n```</code></pre>');
  is("  ```js\n  if (a) {\n    b();\n  }\n  ```", '<pre class="language-js"><code>if (a) {\n  b();\n}</code></pre>');
  is("```py\nprint(1)", '<pre class="language-py"><code>print(1)</code></pre>');
  is('```"><script>\nx\n```', '<pre><code>"&gt;&lt;script&gt;\nx</code></pre>');
});

test("format: inline code is literal, also inside links", () => {
  is("run `a **b** <c>` now", "<p>run <code>a **b** &lt;c&gt;</code> now</p>");
  is("``a ` b``", "<p><code>a ` b</code></p>");
  is("[`npm`](https://example.com)", '<p><a href="https://example.com"><code>npm</code></a></p>');
  is("see https://example.com/`x`", '<p>see <a href="https://example.com/">https://example.com/</a><code>x</code></p>');
  is("one ` backtick", "<p>one ` backtick</p>");
});

test("format: italics, without mangling globs, sums or snake_case", () => {
  is("an *italic* word.", "<p>an <em>italic</em> word.</p>");
  is("***both***", "<p><em><strong>both</strong></em></p>");
  is("2 * 3 * 4", "<p>2 * 3 * 4</p>");
  is("src/*.js and test/*.mjs", "<p>src/*.js and test/*.mjs</p>");
  is("a_b_c and _x_", "<p>a_b_c and <em>x</em></p>");
});

test("format: headings, dividers and quotes", () => {
  is("#### four", "<h4>four</h4>");
  is("a\n\n---\n* * *\n___", "<p>a</p><hr><hr><hr>");
  is("> one\n> two\n>\n> three\nafter", "<blockquote><p>one</p><p>two</p><p>three</p></blockquote><p>after</p>");
});

test("format: lists nest by indentation and keep their number", () => {
  is("- a\n  - b\n    1. c\n- d", "<ul><li>a<ul><li>b<ol><li>c</li></ol></li></ul></li><li>d</li></ul>");
  is("- a\n\t- b", "<ul><li>a<ul><li>b</li></ul></li></ul>");
  is("- a\n1. b", "<ul><li>a</li></ul><ol><li>b</li></ol>");
  is("0. a", '<ol start="0"><li>a</li></ol>');
  is("1. a\n```\nx\n```\n2. b", '<ol><li>a</li></ol><pre><code>x</code></pre><ol start="2"><li>b</li></ol>');
});

test("format: checklists use the Notesnook classes", () => {
  is(
    "- [ ] todo\n- [x] done",
    '<ul class="simple-checklist"><li class="simple-checklist--item"><p>todo</p></li>' +
      '<li class="simple-checklist--item checked"><p>done</p></li></ul>',
  );
});

test("format: tables need a divider row; cells are padded and escaped", () => {
  is(
    "| a | b |\n|:--|--:|\n| 1 | <x> |\n| `p|q` |\nafter",
    "<table><tbody><tr><th><p>a</p></th><th><p>b</p></th></tr>" +
      "<tr><td><p>1</p></td><td><p>&lt;x&gt;</p></td></tr>" +
      "<tr><td><p><code>p|q</code></p></td><td><p></p></td></tr></tbody></table><p>after</p>",
  );
  is("a | b", "<p>a | b</p>");
  is("a | b\n---", "<p>a | b</p><hr>");
});

test("format: emphasis as people type it", () => {
  is("_one_ and __two__ and ~~three~~", "<p><em>one</em> and <strong>two</strong> and <del>three</del></p>");
  is("**Note:**text, word**bold**", "<p><strong>Note:</strong>text, word<strong>bold</strong></p>");
  is("*a **b** c*", "<p><em>a <strong>b</strong> c</em></p>");
  is("~~**x**~~", "<p><del><strong>x</strong></del></p>");
  is("**`code`**", "<p><strong><code>code</code></strong></p>");
  is("edit __init__.py and my_var_name", "<p>edit __init__.py and my_var_name</p>");
  is("src/**/a.js and lib/**/b.js", "<p>src/**/a.js and lib/**/b.js</p>");
  is("**a _b** c_", "<p><strong>a _b</strong> c_</p>");
  is("~5 minutes, ~10 more", "<p>~5 minutes, ~10 more</p>");
});

test("format: links, images, autolinks and escapes", () => {
  is('[t](https://e.com/a "Title")', '<p><a href="https://e.com/a">t</a></p>');
  is("![cat](https://e.com/c.png)", '<p><a href="https://e.com/c.png">cat</a></p>');
  is("<https://e.com/x>", '<p><a href="https://e.com/x">https://e.com/x</a></p>');
  is("(see https://en.wikipedia.org/wiki/A_(b))", '<p>(see <a href="https://en.wikipedia.org/wiki/A_(b)">https://en.wikipedia.org/wiki/A_(b)</a>)</p>');
  is("[w](https://en.wikipedia.org/wiki/A_(b))", '<p><a href="https://en.wikipedia.org/wiki/A_(b)">w</a></p>');
  is("**https://e.com/**", '<p><strong><a href="https://e.com/">https://e.com/</a></strong></p>');
  is("\\*not italic\\* and `a\\*b`", "<p>*not italic* and <code>a\\*b</code></p>");
});

test("format: spaced-out lists and blocks inside items or quotes", () => {
  is("1. a\n\n2. b\n\ntext", "<ol><li>a</li><li>b</li></ol><p>text</p>");
  is("1. run\n\n   ```sh\n   npm i\n   ```\n\n   then wait\n2. done",
    '<ol><li>run<pre class="language-sh"><code>npm i</code></pre><p>then wait</p></li><li>done</li></ol>');
  is("> - a\n> - b\n> > deeper", "<blockquote><ul><li>a</li><li>b</li></ul><blockquote><p>deeper</p></blockquote></blockquote>");
  is("> ```\n> x\n> ```", "<blockquote><pre><code>x</code></pre></blockquote>");
  is("+ plus\n## closed ##", "<ul><li>plus</li></ul><h2>closed</h2>");
});

test("format: every mix of nested list kinds stays balanced", () => {
  is("- a\n  1. b\n  - c", "<ul><li>a<ol><li>b</li></ol><ul><li>c</li></ul></li></ul>");
  const marks = ["- ", "1. ", "- [ ] ", "* ", ""];
  const extras = ["x", "```", "> q", "| a |"];
  let seed = 11;
  const random = (n) => (seed = (seed * 48271) % 2147483647) % n;
  for (let run = 0; run < 30000; run += 1) {
    const input = Array.from({ length: 2 + random(12) }, () =>
      " ".repeat(random(18)) + marks[random(marks.length)] + extras[random(random(4) ? 1 : 4)]).join(random(5) ? "\n" : "\n\n");
    try {
      assertBalanced(toHtml(input));
    } catch (error) {
      throw new Error(`input ${JSON.stringify(input)}\n${error.message}`);
    }
  }
});

test("format: nothing the writer typed is silently dropped", () => {
  is("```npm install\nnpm test\n```", "<pre><code>npm install\nnpm test</code></pre>");
  is("~~~ keep me ~~~\nx", "<pre><code>keep me ~~~\nx</code></pre>");
  assert.match(toHtml("| a | b |\n|---|---|\n| 1 | 2 | 3 |"), /<p>3<\/p>/);
  assert.match(toHtml("| a |\n|---|\n| 1 |\n## Pros | Cons\n- use a | b"), /<\/table><h2>Pros \| Cons<\/h2><ul>/);
  is("- ```js\n  a = 1\n  ```\n- next", '<ul><li><pre class="language-js"><code>a = 1</code></pre></li><li>next</li></ul>');
  is("Use \\` to quote `x`", "<p>Use ` to quote <code>x</code></p>");
  is("[d](https://e.com/a\\_b)", '<p><a href="https://e.com/a_b">d</a></p>');
  is("x = a**2 + b**2", "<p>x = a**2 + b**2</p>");
});

test("format: an oversized table stays as text instead of exploding", () => {
  const input = `${"a|".repeat(12000)}\n${"-|".repeat(12000)}\n${"|\n".repeat(25000)}`;
  const html = toHtml(input.slice(0, MAX_BODY_LENGTH));
  assert.ok(html.length < MAX_BODY_LENGTH * 10, `${html.length}`);
  assert.doesNotMatch(html, /<table/);
  assertBalanced(html);
  const many = toHtml(`|a|\n|-|\n${"|1|\n".repeat(3000)}`);
  assert.doesNotMatch(many, /<table/);
});

test("format: random input never produces unbalanced or unknown markup", () => {
  const parts = ["*", "**", "***", "`", "```", "~~~", "[", "]", "(", ")", "https://e.com/", "- ", "1. ", "- [x] ", "_", "__", "~~", "!", "  - ", "   ",
    "> ", "# ", "|", "---", "<", ">", "&", "\"", "\n", "\n", " ", "  ", "\t", "a", "b", "\u0000", "\\"];
  const allowed = /^(p|h[2-6]|ul|ol|li|pre|code|strong|em|a|del|blockquote|hr|table|tbody|tr|th|td)$/;
  let seed = 7;
  const random = (n) => (seed = (seed * 48271) % 2147483647) % n;
  for (let run = 0; run < 20000; run += 1) {
    const input = Array.from({ length: 1 + random(40) }, () => parts[random(parts.length)]).join("");
    const html = toHtml(input);
    try {
      assertBalanced(html);
      for (const [, name] of html.matchAll(/<\/?([a-z0-9]+)/gi)) assert.match(name, allowed);
    } catch (error) {
      throw new Error(`input ${JSON.stringify(input)}\n${error.message}`);
    }
  }
});

test("format: hostile bodies at the size limit convert quickly", () => {
  const fill = (unit) => unit.repeat(Math.ceil(MAX_BODY_LENGTH / unit.length)).slice(0, MAX_BODY_LENGTH);
  for (const unit of ["`", "a` ``", "*a ", "**a ", "[", "[a](https://", "|", "- a\n", "```\n", "> a\n", "h*h ", "_a ", "~~a ", "*a_ ", "> ", "  - a\n", "[](", "http://(", "a*", "<http://"]) {
    const started = Date.now();
    toHtml(fill(unit));
    const took = Date.now() - started;
    assert.ok(took < 1000, `${JSON.stringify(unit)} took ${took} ms`);
  }
});
