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

for (const [dependency, patch] of Object.entries(patchedDependencies)) {
  const name = dependency.slice(0, dependency.lastIndexOf("@"));
  const folder = dependency.replaceAll("/", "+");
  const copies = folders.filter((f) => f === folder || f.startsWith(`${folder}_`));
  if (!copies.length) fail(`${dependency}: not installed`);
  // One part for each file, then one for each change: its lines as they are after the patch.
  const files = readFileSync(patch, "utf8")
    .split(/^diff --git /m)
    .slice(1);
  for (const copy of copies) {
    const missing = files.flatMap((part) => {
      const [head, ...changes] = part.replace(/\n$/, "").split(/^@@ .*\n/m);
      const file = head.match(/^\+\+\+ b\/(.+)$/m)[1];
      const path = join(store, copy, "node_modules", name, file);
      const text = existsSync(path) ? readFileSync(path, "utf8") : "";
      return changes
        .map((change) => change.replace(/\n$/, "").split("\n"))
        .map((lines) => lines.filter((l) => !/^[-\\]/.test(l)).map((l) => l.slice(1)))
        .filter((lines) => !text.includes(lines.join("\n")))
        .map(() => file);
    });
    if (missing.length) fail(`${copy}: not patched: ${[...new Set(missing)]}`);
    else console.log(`✓ ${copy}`);
  }
}
process.exit(bad ? 1 : 0);
