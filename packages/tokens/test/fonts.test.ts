import { test, vi } from "vitest";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import subsetFont from "subset-font";
import {
  BANGLA_UI_GLYPHS,
  FONT_FILES,
  FONT_LICENSES,
  fontsCss,
  INTER_FEATURES,
  TAKA,
  textOfRange,
  trimOptions,
  unicodeRangeOf,
} from "../src/fonts.ts";
import { baseCss, tailwindCss } from "../src/css.ts";

const pkg = fileURLToPath(new URL("../", import.meta.url));

// Five tests here subset real fonts. That is CPU work: under 1 s on a laptop, but over Vitest's
// default 5 s on a slow CI runner.
vi.setConfig({ testTimeout: 60_000 });

test("font sources and OFL licences exist", () => {
  for (const f of FONT_FILES) assert.ok(statSync(pkg + f.from).size > 0, f.from);
  for (const l of FONT_LICENSES)
    assert.match(readFileSync(pkg + l.from, "utf8"), /SIL Open Font License, Version 1\.1/);
});

test("the taka subset really contains ৳ (#40)", async () => {
  const src = readFileSync(pkg + FONT_FILES.find((f) => f.subset === TAKA)!.from);
  const taka = await subsetFont(src, TAKA, { targetFormat: "woff2" });
  const none = await subsetFont(src, "一", { targetFormat: "woff2" }); // not in the font
  assert.ok(
    taka.length > none.length + 200,
    `taka subset ${taka.length} B vs empty ${none.length} B`,
  );
});

test("/bn font budget <= 120 KB: the three Bengali faces ship without hinting (issue 1098)", async () => {
  const full = FONT_FILES.filter((f) => f.family === "Hind Siliguri" && !f.subset);
  assert.equal(full.length, 3);
  let total = 0;
  for (const f of full) {
    assert.ok(f.unhinted, f.file);
    const src = readFileSync(pkg + f.from);
    const out = await subsetFont(src, null, {
      targetFormat: "woff2",
      keepAllGlyphs: true,
      noHinting: true,
    });
    total += out.length;
  }
  assert.ok(total <= 120 * 1024, `${total} bytes`);
});

const interFace = FONT_FILES.find((f) => f.family === "Inter")!;
const trimmedInter = () =>
  subsetFont(
    readFileSync(pkg + interFace.from),
    textOfRange(interFace.unicodeRange),
    trimOptions(interFace.trim!),
  );

test("Inter ships cut to the weights and features in use, <= 32 KB (issue 1098)", async () => {
  assert.equal(interFace.weight, "400 900");
  assert.deepEqual(interFace.trim!.wght, { min: 400, max: 900 });
  // tabular-nums (prices) needs tnum; the rest is what a browser applies on its own.
  for (const f of ["kern", "calt", "ccmp", "tnum"]) assert.ok(INTER_FEATURES.includes(f), f);
  const out = await trimmedInter();
  // Under the budget, and not an empty shell: the Latin range with its kerning is over 20 KB.
  assert.ok(out.length <= 32 * 1024 && out.length > 20 * 1024, `${out.length} bytes`);
});

test("textOfRange lists every character of a unicode-range", () => {
  assert.equal(textOfRange("U+0041-0043, U+20AC"), "ABC€");
  assert.equal(unicodeRangeOf(textOfRange("U+0131, U+0152-0153")), "U+0131, U+0152, U+0153");
});

test("English page font budget <= 120 KB (Inter + ৳ in 3 weights + Bangla UI subset)", async () => {
  const inter = (await trimmedInter()).length;
  let taka = 0;
  for (const f of FONT_FILES.filter((x) => x.subset)) {
    taka += (await subsetFont(readFileSync(pkg + f.from), f.subset!, { targetFormat: "woff2" }))
      .length;
  }
  assert.ok(inter + taka <= 120 * 1024, `${inter + taka} bytes`);
});

test("fonts.css: swap, unicode ranges, taka faces declared after the full Bengali faces", () => {
  const css = fontsCss();
  assert.equal((css.match(/font-display: swap/g) ?? []).length, FONT_FILES.length);
  assert.doesNotMatch(css, /https?:\/\//, "no CDN");
  for (const w of [400, 600, 700]) {
    const full = css.indexOf(`hind-siliguri-bengali-${w}.woff2`);
    const taka = css.indexOf(`hind-siliguri-taka-${w}.woff2`);
    assert.ok(full > -1 && taka > full, `weight ${w} order`);
  }
  assert.match(css, /unicode-range: U\+09F3;/);
});

const uiFace = FONT_FILES.find((f) => f.family === "Hind Siliguri UI")!;

test("Bangla UI subset: <= 4 KB and covers every glyph of the language switch", async () => {
  const src = readFileSync(pkg + uiFace.from);
  const ui = await subsetFont(src, BANGLA_UI_GLYPHS, { targetFormat: "woff2" });
  assert.ok(ui.length <= 4 * 1024, `${ui.length} bytes`);
  const empty = await subsetFont(src, "一", { targetFormat: "woff2" });
  for (const ch of new Set(BANGLA_UI_GLYPHS)) {
    const one = await subsetFont(src, ch, { targetFormat: "woff2" });
    assert.ok(one.length > empty.length + 50, `glyph ${ch} missing from Hind Siliguri`);
  }
  // The face claims exactly these code points, so other Bangla text never falls into it.
  assert.equal(uiFace.unicodeRange, "U+0982, U+09AC, U+09B2, U+09BE");
  assert.equal(unicodeRangeOf(BANGLA_UI_GLYPHS), uiFace.unicodeRange);
  assert.equal(uiFace.weight, "600");
});

test("font-bangla-ui: the subset family first, then full Hind Siliguri (Tailwind + base.css)", () => {
  assert.match(baseCss(), /--tn-font-bangla-ui: "Hind Siliguri UI", "Hind Siliguri"/);
  assert.match(tailwindCss(), /--font-bangla-ui: var\(--tn-font-bangla-ui\)/);
  assert.match(fontsCss(), /font-family: "Hind Siliguri UI";[^}]*hind-siliguri-ui-600\.woff2/);
});

test("display fonts (#698): Latin-only files, no CDN, fallback faces match the metrics", async () => {
  const { DISPLAY_FONTS, displayStack, fallbackFace } = await import("../src/fonts.ts");
  for (const d of Object.values(DISPLAY_FONTS)) {
    const files = FONT_FILES.filter((f) => f.family === d.family);
    assert.ok(files.length > 0, d.family);
    for (const f of files)
      assert.doesNotMatch(f.unicodeRange, /U\+09/, "no Bengali in a display face");
  }
  const arial = { ascent: 1854, descent: -434, lineGap: 67, unitsPerEm: 2048, xWidthAvg: 913 };
  const face = fallbackFace(
    "X",
    { ascent: 1000, descent: -250, lineGap: 0, unitsPerEm: 1000, xWidthAvg: 500 },
    arial,
  );
  assert.match(face, /src: local\("Arial"\)/);
  assert.match(face, /size-adjust: 112\.1\d%/);
  assert.match(face, /ascent-override: 89\.\d+%/);
  // Bangla and ৳ keep falling through to Hind Siliguri
  assert.match(displayStack("poppins"), /"Poppins", "Poppins Fallback", "Inter", "Hind Siliguri"/);
});

test("Bangla fallback (issue 2015): the device's font, scaled, for Bangla only, in every stack", async () => {
  const { banglaFallbackFaces, displayStack, BENGALI_RANGE } = await import("../src/fonts.ts");
  const faces = banglaFallbackFaces({ ascent: 1116, descent: -501, unitsPerEm: 1000 });
  assert.equal(faces.length, 3);
  for (const f of faces) {
    assert.doesNotMatch(f, /url\(/, "nothing to download");
    assert.ok(f.includes(`unicode-range: ${BENGALI_RANGE};`), "Latin text never falls into it");
  }
  // Scaled back up, the line is as high as Hind Siliguri's own: 1.116 em up, 0.501 em down.
  assert.match(
    faces[0]!,
    /size-adjust: 91\.99%;\s+ascent-override: 121\.32%;\s+descent-override: 54\.46%/,
  );
  const stacks = [baseCss(), displayStack("poppins")].join("\n").match(/"Hind Siliguri",[^;]*/g)!;
  assert.ok(stacks.length >= 4);
  for (const s of stacks) assert.match(s, /^"Hind Siliguri", "Hind Siliguri Fallback"/);
});

test("first-load font bytes on an English page with a display font <= 120 KB (#698)", () => {
  const size = (f: (typeof FONT_FILES)[number]) => statSync(pkg + f.from).size;
  const inter = size(FONT_FILES.find((f) => f.family === "Inter")!);
  const taka = 3 * 2500; // measured in the test above; generous
  const montserrat = size(FONT_FILES.find((f) => f.family === "Montserrat")!);
  const poppins = FONT_FILES.filter((f) => f.family === "Poppins").reduce((n, f) => n + size(f), 0);
  assert.ok(inter + taka + Math.max(montserrat, poppins) <= 120 * 1024);
});
