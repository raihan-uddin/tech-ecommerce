#!/usr/bin/env node
// tn-check-hardcoded [paths...]  (default: apps packages)
// Exit 1 when a hard-coded colour or arbitrary Tailwind value is found.
import { readdirSync, readFileSync, statSync, existsSync } from "node:fs";
import { join, relative } from "node:path";
import { findHardcoded, DEFAULT_IGNORES, CHECKED_EXTENSIONS } from "./check.ts";

const roots = process.argv.slice(2).length ? process.argv.slice(2) : ["apps", "packages"];
const cwd = process.cwd();
const ignored = (p: string) =>
  DEFAULT_IGNORES.some((r) => r.test(relative(cwd, p).split("\\").join("/")));

function* walk(p: string): Generator<string> {
  if (!existsSync(p) || ignored(p + (statSync(p).isDirectory() ? "/" : ""))) return;
  if (statSync(p).isDirectory()) {
    for (const e of readdirSync(p).sort()) yield* walk(join(p, e));
  } else if (CHECKED_EXTENSIONS.test(p)) {
    yield p;
  }
}

let count = 0;
for (const r of roots) {
  for (const file of walk(r)) {
    for (const f of findHardcoded(readFileSync(file, "utf8"))) {
      count++;
      console.log(`${relative(cwd, file)}:${f.line}:${f.column}  ${f.rule}  ${f.message}`);
    }
  }
}
if (count) {
  console.error(
    `\n${count} hard-coded value(s). Styles come from @technova/tokens (docs/design/design-system.md).`,
  );
  process.exit(1);
}
