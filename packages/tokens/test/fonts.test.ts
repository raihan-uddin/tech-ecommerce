import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import subsetFont from "subset-font";
import { FONT_FILES, FONT_LICENSES, fontsCss, TAKA } from "../src/fonts.ts";

const pkg = fileURLToPath(new URL("../", import.meta.url));

test("font sources and OFL licences exist", () => {
  for (const f of FONT_FILES) assert.ok(statSync(pkg + f.from).size > 0, f.from);
  for (const l of FONT_LICENSES)
    assert.match(readFileSync(pkg + l.from, "utf8"), /SIL Open Font License, Version 1\.1/);
});

test("the taka subset really contains ৳ (#40)", async () => {
  const src = readFileSync(pkg + FONT_FILES.find((f) => f.subset)!.from);
  const taka = await subsetFont(src, TAKA, { targetFormat: "woff2" });
  const none = await subsetFont(src, "一", { targetFormat: "woff2" }); // not in the font
  assert.ok(
    taka.length > none.length + 200,
    `taka subset ${taka.length} B vs empty ${none.length} B`,
  );
});

test("English page font budget <= 120 KB (Inter + ৳ in 3 weights)", async () => {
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
