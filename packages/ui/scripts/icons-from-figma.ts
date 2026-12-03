// Turns the merged export of scripts/export-icons.figma.js ({ name: "<svg…>" })
// into src/icons/icons.json (name -> path d strings). Fails if an icon uses
// anything but 24x24 stroke-2 round paths, so a new drawing style is noticed.
//   node scripts/icons-from-figma.ts <merged-export.json>
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const STD = 'stroke-width="2" stroke-linecap="round" stroke-linejoin="round" stroke="#0F172A"';
const raw = JSON.parse(readFileSync(process.argv[2]!, "utf8")) as Record<string, string>;
const icons: Record<string, string[]> = {};
for (const name of Object.keys(raw).sort()) {
  const svg = raw[name]!;
  if (!svg.startsWith('<svg width="24" height="24" viewBox="0 0 24 24" fill="none"'))
    throw new Error(`${name}: not a 24x24 icon`);
  const paths = [...svg.matchAll(/<path ([^>]*)\/>/g)].map((m) => m[1]!.trim());
  if (svg.split("<").length - 1 !== paths.length + 2) throw new Error(`${name}: non-path element`);
  icons[name] = paths.map((p) => {
    const m = /^d="([^"]+)" (.*)$/.exec(p);
    if (!m || m[2] !== STD) throw new Error(`${name}: unexpected path attributes: ${p}`);
    return m[1]!;
  });
}
const out = fileURLToPath(new URL("../src/icons/icons.json", import.meta.url));
const comment =
  "Generated from Figma Design System icons (47:19608, section Icons 2:34) by scripts/export-icons.figma.js + scripts/icons-from-figma.ts. 24x24, stroke 2, round caps/joins. Do not edit by hand.";
writeFileSync(out, JSON.stringify({ $comment: comment, icons }, null, 2) + "\n");
console.log(`icons.json: ${Object.keys(icons).length} icons`);
