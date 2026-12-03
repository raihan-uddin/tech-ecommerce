// #54 CI check: every key in en.json exists in bn.json and the other way round, nothing is empty,
// and ICU placeholders match. Keys used in code are checked by `pnpm typecheck` (src/global.d.ts).
import { createTranslator } from "next-intl";
import { describe, expect, it } from "vitest";
import { formats } from "../src/i18n/formats.ts";
import bn from "../messages/bn.json" with { type: "json" };
import en from "../messages/en.json" with { type: "json" };

type Tree = { [key: string]: string | Tree };

function flatten(tree: Tree, prefix = ""): Map<string, string> {
  const out = new Map<string, string>();
  for (const [k, v] of Object.entries(tree)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (typeof v === "string") out.set(key, v);
    else for (const [kk, vv] of flatten(v, key)) out.set(kk, vv);
  }
  return out;
}

const placeholders = (s: string) => [...s.matchAll(/\{(\w+)/g)].map((m) => m[1]).sort();

const enMap = flatten(en);
const bnMap = flatten(bn);

describe("message catalogues", () => {
  it("bn has every en key and no extra keys", () => {
    expect([...bnMap.keys()].sort()).toEqual([...enMap.keys()].sort());
  });

  it("no message is empty", () => {
    for (const [key, value] of [...enMap, ...bnMap]) expect(value.trim(), key).not.toBe("");
  });

  it("placeholders match between locales", () => {
    for (const [key, value] of enMap) {
      expect(placeholders(bnMap.get(key) ?? ""), key).toEqual(placeholders(value));
    }
  });

  it("bn strings use Latin digits (owner decision)", () => {
    for (const [key, value] of bnMap) expect(value, key).not.toMatch(/[০-৯]/);
  });

  it("bn strings are Unicode NFC Bangla, not Bijoy/ANSI text", () => {
    for (const [key, value] of bnMap) {
      expect(value, key).toBe(value.normalize("NFC"));
      // Text pasted from Bijoy/SutonnyMJ arrives as Latin look-alikes ("Avgvi †`k") instead of
      // U+0980-U+09FF: Latin-1/cp1252 symbols (© is allowed), or Latin words with no Bangla at all.
      expect(value, key).not.toMatch(/[\u0080-\u00A8\u00AA-\u00FF\u0152\u0153\u0160\u0161\u0178\u0192\u02C6\u02DC\u2020\u2021\u2030\u2039\u203A\u2122]/u);
      const text = value.replace(/\{[^}]*\}/g, "");
      if (/[a-z]{4,}/.test(text)) expect(text, key).toMatch(/[\u0980-\u09FF]/u);
    }
  });

  it("bn numbers and dates in messages use the latn formats (no Bangla digits)", () => {
    for (const [key, value] of bnMap) {
      expect(value, `${key}: use {count, number, latn} instead of #`).not.toContain("#");
      expect(value, key).not.toMatch(/\{\s*\w+\s*,\s*(number|date|time)\s*\}/);
      expect(value, key).not.toMatch(/\{\s*\w+\s*,\s*(number|date|time)\s*,\s*(?!latn\s*\})/);
    }
    const t = createTranslator({
      locale: "bn",
      timeZone: "Asia/Dhaka",
      formats,
      messages: {
        n: "{count, plural, other {{count, number, latn}টি পণ্য}}",
        d: "{date, date, latn}",
      },
    });
    expect(t("n", { count: 125000 })).toBe("1,25,000টি পণ্য");
    expect(t("d", { date: new Date("2026-12-10T06:00:00Z") })).toBe("10 ডিসেম্বর, 2026");
  });
});
