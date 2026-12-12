import { test } from "vitest";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import subsetFont from "subset-font";
import {
  BANGLA_UI_GLYPHS,
  FONT_FILES,
  FONT_LICENSES,
  fontsCss,
  TAKA,
  unicodeRangeOf,
} from "../src/fonts.ts";
import { baseCss, tailwindCss } from "../src/css.ts";

const pkg = fileURLToPath(new URL("../", import.meta.url));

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

test("English page font budget <= 120 KB (Inter + ৳ in 3 weights + Bangla UI subset)", async () => {
  const inter = statSync(pkg + FONT_FILES[0]!.from).size;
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
