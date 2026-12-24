// Copies and subsets the font files into dist/fonts and writes dist/fonts.css.
import { mkdirSync, readFileSync, writeFileSync, copyFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import subsetFont from "subset-font";
import { createRequire } from "node:module";
import {
  DISPLAY_FONTS,
  FONT_FILES,
  FONT_LICENSES,
  banglaFallbackFaces,
  fallbackFace,
  fontsCss,
  textOfRange,
  trimOptions,
} from "../src/fonts.ts";

const require = createRequire(import.meta.url);
const metrics = (name: string) => require(`@capsizecss/metrics/${name}`);

const root = fileURLToPath(new URL("../", import.meta.url));
const out = `${root}dist/fonts/`;
mkdirSync(out, { recursive: true });

const sizes: Record<string, number> = {};
for (const f of FONT_FILES) {
  const src = readFileSync(root + f.from);
  const data = f.subset
    ? await subsetFont(src, f.subset, { targetFormat: "woff2" })
    : f.unhinted
      ? await subsetFont(src, null, { targetFormat: "woff2", keepAllGlyphs: true, noHinting: true })
      : f.trim
        ? await subsetFont(src, textOfRange(f.unicodeRange), trimOptions(f.trim))
        : src;
  writeFileSync(out + f.file, data);
  sizes[f.file] = data.length;
}
for (const l of FONT_LICENSES) copyFileSync(root + l.from, out + l.file);
writeFileSync(
  `${root}dist/fonts.css`,
  fontsCss(FONT_FILES, "./fonts/", [
    ...Object.values(DISPLAY_FONTS).map((d) =>
      fallbackFace(d.family, metrics(d.metrics), metrics("arial")),
    ),
    ...banglaFallbackFaces(metrics("hindSiliguri")),
  ]),
);
writeFileSync(
  `${out}manifest.json`,
  JSON.stringify(
    FONT_FILES.map((f) => ({ ...f, from: undefined, bytes: sizes[f.file] })),
    null,
    2,
  ) + "\n",
);
console.log(
  "fonts:",
  Object.entries(sizes)
    .map(([k, v]) => `${k} ${(v / 1024).toFixed(1)} KB`)
    .join(", "),
);
