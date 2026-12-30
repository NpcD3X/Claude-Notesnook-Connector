import assert from "node:assert/strict";
import { test } from "./harness.mjs";
import { loadConfig } from "../src/core/config.js";
import { saveNoteTool } from "../src/core/mcp.js";
import { MAX_NOTEBOOKS, buildPayload } from "../src/core/notesnook.js";
import { testEnv } from "./helpers.mjs";

const ID = "0123456789abcdef01234567";
const OTHER = "89abcdef0123456789abcdef";
const note = (extra) => ({ title: "t", body: "b", ...extra });

test("notebooks: names and ids become notebookIds, without repeats", () => {
  const map = { "reading list": ID };
  const payload = buildPayload(note({ notebooks: ["Reading List", ID, OTHER.toUpperCase()] }), {}, map);
  assert.deepEqual(payload.notebookIds, [ID, OTHER]);
  assert.equal("tagIds" in payload, false);
});

test("notebooks: bad input is refused with a useful message", () => {
  assert.throws(() => buildPayload(note({ notebooks: "work" })), /notebooks must be an array/);
  assert.throws(() => buildPayload(note({ notebooks: [1] })), /Each notebook must be a string/);
  assert.throws(() => buildPayload(note({ notebooks: ["x"] })), /set NOTESNOOK_NOTEBOOKS/);
  assert.throws(() => buildPayload(note({ notebooks: ["x"] }), {}, { work: ID }), /Configured notebooks: work/);
  assert.throws(() => buildPayload(note({ notebooks: ["constructor"] }), {}, {}), /Unknown notebook/);
  assert.throws(() => buildPayload(note({ notebooks: Array(MAX_NOTEBOOKS + 1).fill(ID) })), /At most 20 notebooks/);
});

test("notebooks: pinned and favorite are sent only when true", () => {
  const on = buildPayload(note({ pinned: true, favorite: true }));
  assert.equal(on.pinned, true);
  assert.equal(on.favorite, true);
  const off = buildPayload(note({ pinned: false }));
  assert.equal("pinned" in off, false);
  assert.equal("favorite" in off, false);
  assert.throws(() => buildPayload(note({ pinned: "yes" })), /pinned must be true or false/);
  assert.throws(() => buildPayload(note({ favorite: 1 })), /favorite must be true or false/);
});

test("notebooks: configuration accepts spaces and other scripts, rejects bad ids", () => {
  const config = loadConfig(testEnv({ NOTESNOOK_NOTEBOOKS: `Reading List:${ID}, ghi chú:${OTHER},دفتر:${ID}` }));
  assert.deepEqual(Object.keys(config.notebookMap), ["reading list", "ghi chú", "دفتر"]);
  assert.throws(() => loadConfig(testEnv({ NOTESNOOK_NOTEBOOKS: "work:nope" })), /NOTESNOOK_NOTEBOOKS/);
  assert.throws(() => loadConfig(testEnv({ NOTESNOOK_NOTEBOOKS: ID })), /name:24-hex-id/);
  const free = loadConfig(testEnv({ NOTESNOOK_NOTEBOOKS: `R&D:${ID},Bob's notes (v1.0) 📚:${OTHER}` }));
  assert.deepEqual(Object.keys(free.notebookMap), ["r&d", "bob's notes (v1.0) 📚"]);
  assert.throws(() => loadConfig(testEnv({ NOTESNOOK_NOTEBOOKS: `a:b:${ID}` })), /without commas or colons/);
});

test("notebooks: the tool lists configured names but never their ids", () => {
  const tool = saveNoteTool({ tagMap: { work: ID }, notebookMap: { projects: OTHER } });
  assert.match(tool.inputSchema.properties.tags.description, /Configured: work\./);
  assert.match(tool.inputSchema.properties.notebooks.description, /Configured: projects\./);
  assert.equal(JSON.stringify(tool).includes(ID), false);
  assert.equal(JSON.stringify(tool).includes(OTHER), false);
  assert.doesNotMatch(saveNoteTool({}).inputSchema.properties.tags.description, /Configured/);
});
