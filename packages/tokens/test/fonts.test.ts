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
  HEADING_FAMILIES,
  TAKA,
  unicodeRangeOf,
} from "../src/fonts.ts";
import { baseCss, tailwindCss } from "../src/css.ts";
import { HEADING_FONT_PRESETS, presetCss } from "../src/presets.ts";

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

test("heading fonts (issue 361): every preset family has faces; none is preloaded or used by default", () => {
  const families = Object.values(HEADING_FONT_PRESETS).filter((f) => f !== null);
  assert.deepEqual(families, Object.values(HEADING_FAMILIES));
  for (const family of families) {
    const faces = FONT_FILES.filter((f) => f.family === family);
    assert.deepEqual(
      faces.map((f) => f.weight),
      ["600", "700"],
    );
    assert.ok(faces.every((f) => !f.preload));
    // Not named by any base token: the browser requests the files only once a shop picks it.
    assert.doesNotMatch(baseCss() + tailwindCss(), new RegExp(family));
  }
});

test("presetCss: the defaults add nothing; each preset overrides one token", () => {
  const base = { radius: "rounded", cardStyle: "elevated", headingFont: "inter" } as const;
  assert.equal(presetCss(base), "");
  assert.equal(
    presetCss({ ...base, radius: "soft" }),
    "html[data-theme]{--tn-radius-card:var(--tn-radius-2xl)}",
  );
  assert.equal(
    presetCss({ ...base, cardStyle: "flat" }),
    "html[data-theme]{--tn-shadow-card:none}",
  );
  assert.equal(
    presetCss({ radius: "sharp", cardStyle: "flat", headingFont: "montserrat" }),
    'html[data-theme]{--tn-radius-card:var(--tn-radius-md);--tn-shadow-card:none;--tn-font-display:"Montserrat",var(--tn-font-sans)}' +
      "h1,h2,h3,h4{font-family:var(--tn-font-display)}",
  );
  // The overridden tokens exist in base.css.
  for (const token of ["--tn-radius-card", "--tn-shadow-card", "--tn-font-display"])
    assert.match(baseCss(), new RegExp(`${token}:`));
});
