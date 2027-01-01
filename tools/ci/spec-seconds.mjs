#!/usr/bin/env node
// Refreshes apps/backend/integration-tests/spec-seconds.json from the logs of green CI runs:
//   node tools/ci/spec-seconds.mjs <run-id> [<run-id> …]
// Pick recent pull-request runs whose backend integration shards all ran (3 or more runs evens out
// slow runners). A spec's time is the wall time from the line before it (the previous spec's
// PASS line, or the start of the test step) to its own PASS line, so module loading and database
// setup count too; the median over the runs is kept. Needs `gh` signed in to the repository.
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";

const runs = process.argv.slice(2);
if (!runs.length) {
  console.error("usage: node tools/ci/spec-seconds.mjs <run-id> [<run-id> …]");
  process.exit(1);
}

const gh = (...args) =>
  execFileSync("gh", ["api", ...args], { maxBuffer: 1 << 30, encoding: "utf8" });
const at = (line) => Date.parse(line.slice(0, 23) + "Z");

const seen = {};
for (const run of runs) {
  const jobs = gh(
    "--paginate",
    `repos/{owner}/{repo}/actions/runs/${run}/jobs`,
    "--jq",
    '.jobs[] | select(.name | startswith("backend integration tests (")) | select(.conclusion == "success") | .id',
  )
    .split("\n")
    .filter(Boolean);
  if (!jobs.length) console.warn(`run ${run}: no green integration shard, skipped`);
  for (const job of jobs) {
    let previous;
    const log = gh("--allow-escape-sequences", `repos/{owner}/{repo}/actions/jobs/${job}/logs`);
    for (const raw of log.split("\n")) {
      const line = raw.replace(/\x1b\[[0-9;]*m/g, "");
      if (line.includes("##[group]Run pnpm --filter @technova/backend test:integration")) {
        previous = at(line);
        continue;
      }
      const spec = line.match(/ (?:PASS|FAIL) +(\S+\.spec\.[jt]s)\b/)?.[1];
      if (!spec || previous === undefined) continue;
      (seen[spec] ??= []).push((at(line) - previous) / 1000);
      previous = at(line);
    }
  }
}

const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const out = Object.fromEntries(
  Object.keys(seen)
    .sort()
    .map((spec) => [spec, Math.max(1, Math.round(median(seen[spec])))]),
);
const file = new URL("../../apps/backend/integration-tests/spec-seconds.json", import.meta.url);
writeFileSync(file, JSON.stringify(out, null, 2) + "\n");
const total = Object.values(out).reduce((a, b) => a + b, 0);
console.log(`${Object.keys(out).length} specs, ${Math.round(total / 60)} min in all`);
