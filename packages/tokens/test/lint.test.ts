import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { findHardcoded } from "../src/lint/check.ts";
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
