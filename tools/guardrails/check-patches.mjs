// Fails when an installed package lacks its patch from patches/. pnpm can report success and still
// leave the original files in place (seen on 25 Dec 2026). Run in the repo root after an install in
// an empty folder, by CI and by infra/docker/backend.Dockerfile. In an older folder, copies that
// earlier installs left behind fail too.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const { patchedDependencies } = JSON.parse(readFileSync("package.json", "utf8")).pnpm;
const store = "node_modules/.pnpm";
const folders = readdirSync(store);
let bad = 0;
const fail = (message) => {
  console.error(`✗ ${message}`);
  bad++;
};

/** The changes in a patch file: for each its file, and its lines before and after. */
const changesOf = (patch) =>
  readFileSync(patch, "utf8")
    .split(/^diff --git /m)
    .slice(1)
    .flatMap((part) => {
      const [head, ...changes] = part.split(/^@@ .*\n/m);
      const file = head.match(/^\+\+\+ b\/(.+)$/m)?.[1];
      if (!file || !changes.length) return [{ unclear: head.split("\n")[0] }];
      return changes.map((change) => {
        const lines = change.replace(/\n$/, "").split("\n");
        const without = (sign) =>
          lines
            .filter((l) => l[0] !== sign && l[0] !== "\\")
            .map((l) => l.slice(1))
            .join("\n");
        const onlyDeletes = !lines.some((l) => l[0] === "+");
        return { file, onlyDeletes, before: without("+"), after: without("-") };
      });
    });

for (const [dependency, patch] of Object.entries(patchedDependencies)) {
  const name = dependency.slice(0, dependency.lastIndexOf("@"));
  const version = dependency.replaceAll("/", "+");
  const installed = folders.filter((f) => f.startsWith(`${name.replaceAll("/", "+")}@`));
  const copies = installed.filter((f) => f === version || f.startsWith(`${version}_`));
  const changes = changesOf(patch);

  if (!copies.length) fail(`${dependency}: not installed`);
  if (!changes.length) fail(`${patch}: has no changes`);
  for (const other of installed.filter((f) => !copies.includes(f)))
    fail(`${other}: another version than the patched ${dependency}`);
  for (const { unclear } of changes.filter((c) => c.unclear))
    fail(`${patch}: this check can't judge a file that is deleted, renamed or binary: ${unclear}`);
  for (const copy of copies) {
    const missing = changes.filter(({ unclear, file, onlyDeletes, before, after }) => {
      if (unclear) return false;
      const path = join(store, copy, "node_modules", name, file);
      const text = existsSync(path) ? readFileSync(path, "utf8") : "";
      // Where a patch only deletes, the lines around it can stand in the original too.
      return !text || !text.includes(after) || (onlyDeletes && text.includes(before));
    });
    if (missing.length) fail(`${copy}: not patched: ${[...new Set(missing.map((c) => c.file))]}`);
    else if (changes.length) console.log(`✓ ${copy}`);
  }
}
if (bad)
  console.error(
    "Delete node_modules and install again. If it stays, the patch doesn't fit the installed version: make it again (pnpm patch) or drop it from package.json.",
  );
process.exit(bad ? 1 : 0);
