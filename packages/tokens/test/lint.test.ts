import { test } from "vitest";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { findHardcoded, maskComments } from "../src/lint/check.ts";
import plugin from "../src/lint/eslint.ts";

const fixtures = fileURLToPath(new URL("./fixtures/", import.meta.url));
const cli = fileURLToPath(new URL("../src/lint/cli.ts", import.meta.url));

test("flags hard-coded colours and arbitrary Tailwind values (#42)", () => {
  const bad = [
    'const c = "#1d4ed8";',
    "color: #fff;",
    "background: rgb(0 0 0 / 0.5);",
    '<div className="bg-[#1d4ed8] p-4" />',
    '<p className="text-[13px]" />',
    '<p className="md:px-[18px]" />',
    '<p className="[color:#fff]" />',
  ];
  for (const line of bad) assert.ok(findHardcoded(line).length > 0, line);
});

test("does not flag tokens, ids or allowed lines", () => {
  const ok = [
    '<div className="bg-brand-primary text-fg-muted p-4 rounded-card" />',
    '<a href="#main">Skip</a>',
    'const id = "#add";',
    "color: var(--tn-brand-primary);",
    'const c = "#1d4ed8"; // tn-allow-hardcoded: payment brand mark',
    '<div className="grid-cols-[repeat(5,minmax(0,1fr))]" />',
  ];
  for (const line of ok) assert.deepEqual(findHardcoded(line), [], line);
});

test("skips comments (issue refs, documented examples) but not code", () => {
  const ok = [
    "// Business name from settings (issue #367)",
    "const x = 1; // see #123 and bg-[#1d4ed8]",
    "/* colour was #1d4ed8 before issue #555 */",
    "{/* JSX comment #fff */}",
    "<!-- mdx note #333 -->",
    " * JSDoc line inside a block: #1d4ed8",
  ];
  assert.deepEqual(findHardcoded(`/**\n${ok[5]}\n * see issue #367\n */`), []);
  for (const line of ok.slice(0, 5)) assert.deepEqual(findHardcoded(line), [], line);
  // code next to a comment, and "//" inside strings, are still checked
  assert.equal(findHardcoded('const c = "#1d4ed8"; // brand blue').length, 1);
  assert.equal(findHardcoded('const u = "https://x.test"; const c = "#fff";').length, 1);
  assert.equal(findHardcoded("color: #fff; /* ok */ background: #000;").length, 2);
  // multi-line block comment keeps line numbers
  const f = findHardcoded('/*\n#1d4ed8\n*/\nconst c = "#abc123";');
  assert.deepEqual(
    f.map((x) => x.line),
    [4],
  );
  assert.equal(maskComments("a // b\nc").split("\n")[1], "c");
});

test("CLI exits 1 on a file with #1d4ed8 and 0 on a clean one", () => {
  const bad = spawnSync(process.execPath, [cli, "bad.tsx"], { cwd: fixtures, encoding: "utf8" });
  assert.equal(bad.status, 1, bad.stdout + bad.stderr);
  assert.match(bad.stdout, /bad\.tsx:3:\d+ +hex-colour/);
  const good = spawnSync(process.execPath, [cli, "good.tsx"], { cwd: fixtures, encoding: "utf8" });
  assert.equal(good.status, 0, good.stdout + good.stderr);
});

test("ESLint plugin reports through the rule context", () => {
  const reports: unknown[] = [];
  const rule = plugin.rules["no-hardcoded-values"];
  const visitor = rule.create({
    sourceCode: { getText: () => 'export const x = "#1d4ed8";' },
    report: (d) => reports.push(d),
  });
  visitor["Program:exit"]();
  assert.equal(reports.length, 1);
});
