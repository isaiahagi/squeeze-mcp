import { test } from "node:test";
import assert from "node:assert/strict";
import { squeeze, cleanLines, signature } from "../dist/squeeze.js";

test("short output passes through unchanged", () => {
  const s = squeeze("one\ntwo\nthree");
  assert.equal(s.text, "one\ntwo\nthree");
  assert.equal(s.keptLines, 3);
});

test("colour codes and progress redraws are removed", () => {
  assert.deepEqual(cleanLines("\x1b[32mok\x1b[0m\r\n10%\r50%\r100%\n\n\n\nend\n\n"), ["ok", "100%", "", "end"]);
});

test("volatile parts are ignored when spotting repeats", () => {
  assert.equal(signature("Downloading 12/400 (3.5 MB)"), signature("Downloading 13/400 (3.6 MB)"));
  assert.notEqual(signature("Compiling a.ts"), signature("Error in a.ts"));
});

test("repeated lines collapse to first, count and last", () => {
  const raw = Array.from({ length: 200 }, (_, i) => `Downloading package ${i}/200`).join("\n");
  const s = squeeze(raw);
  assert.deepEqual(s.text.split("\n"), ["Downloading package 0/200", "  … 198 similar lines", "Downloading package 199/200"]);
});

test("errors buried in noise are kept with context, and the tail survives", () => {
  const lines = [];
  for (let i = 0; i < 500; i++) lines.push(`step ${i} ok: compiled module_${String.fromCharCode(97 + (i % 26))}${i}.js`);
  lines.splice(250, 0, "  before the error", "TypeError: Cannot read properties of undefined (reading 'id')", "    at load (src/user.ts:42:7)");
  lines.push("Tests: 1 failed, 41 passed, 42 total");
  const s = squeeze(lines.join("\n"), { budgetLines: 40 });
  assert.ok(s.keptLines <= 40 + 10, "stays near the budget (markers excluded)");
  assert.match(s.text, /TypeError: Cannot read properties/);
  assert.match(s.text, /src\/user\.ts:42:7/);
  assert.match(s.text, /before the error/);
  assert.match(s.text, /Tests: 1 failed, 41 passed, 42 total$/);
  assert.match(s.text, /lines omitted/);
  assert.ok(s.keptChars < s.originalChars / 5, "cuts most of the text");
});

test("omitted counts add up to the original line count", () => {
  const raw = Array.from({ length: 300 }, (_, i) => `line ${String.fromCharCode(97 + (i % 26)).repeat(3)} ${i}`).join("\n");
  const s = squeeze(raw, { budgetLines: 20 });
  const shown = s.text.split("\n");
  const omitted = shown.filter(l => l.startsWith("… [")).reduce((n, l) => n + Number(l.match(/\d+/)[0]), 0);
  const kept = shown.filter(l => !l.startsWith("… [")).length;
  assert.equal(omitted + kept, 300);
});

test("very long lines are cut", () => {
  const s = squeeze("x".repeat(1000), { maxLineLength: 100 });
  assert.match(s.text, /^x{100} … \(\+900 chars\)$/);
});
