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

// Text pasted from Bijoy/SutonnyMJ arrives as Latin look-alikes ("Avgvi †`k" = আমার দেশ) instead of
// U+0980-U+09FF. Best effort: cp1252 glyphs Bijoy uses for vowel signs (© ® × · ° allowed), or a
// string with no Bangla at all that has Bijoy's ASCII letters (` \ | ~ ^) inside words.
const bijoySymbols = /[\u0080-¨ª-­¯±-¶¸-ÖØ-ÿŒœŠšŸƒˆ˜†‡‰‹›]/u;
const looksLikeBijoy = (s: string) =>
  bijoySymbols.test(s) || (!/[ঀ-৿]/u.test(s) && /\w[`\\|~^]|[`\\|~^]\w/.test(s));

// next-intl formats numbers and dates for "bn" with Bangla digits unless the latn format is named.
const nonLatnFormat = /\{\s*\w+\s*,\s*(?:number|date|time)\s*(?:\}|,(?!\s*latn\s*\}))/;
const pluralPound = /\b(?:plural|selectordinal)\b[^]*#/;

const enMap = flatten(en);
const bnMap = flatten(bn);

/** Nested key paths present on only one side. Both arrays empty means the trees match. */
export function catalogueKeyDiff(
  enKeys: Iterable<string>,
  bnKeys: Iterable<string>,
): { missingFromBn: string[]; extraInBn: string[] } {
  const bnSet = new Set(bnKeys);
  const enSet = new Set(enKeys);
  return {
    missingFromBn: [...enSet].filter((key) => !bnSet.has(key)).sort(),
    extraInBn: [...bnSet].filter((key) => !enSet.has(key)).sort(),
  };
}

describe("catalogueKeyDiff (issue 54)", () => {
  it("names the missing and extra nested keys", () => {
    expect(catalogueKeyDiff(["home.title", "home.nest.a"], ["home.title", "home.nest.b"])).toEqual({
      missingFromBn: ["home.nest.a"],
      extraInBn: ["home.nest.b"],
    });
  });
});

describe("message catalogues", () => {
  it("en and bn have exactly the same nested keys", () => {
    const diff = catalogueKeyDiff(enMap.keys(), bnMap.keys());
    expect(
      diff,
      [
        "message catalogues differ",
        `missing from bn.json: ${diff.missingFromBn.join(", ") || "(none)"}`,
        `extra in bn.json: ${diff.extraInBn.join(", ") || "(none)"}`,
      ].join("\n"),
    ).toEqual({ missingFromBn: [], extraInBn: [] });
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
      expect(value, `${key}: retype য়/ড়/ঢ় as letter + nukta (NFC)`).toBe(value.normalize("NFC"));
      expect(looksLikeBijoy(value), key).toBe(false);
    }
  });

  it("the Bijoy and latn-format checks catch what they should", () => {
    expect(looksLikeBijoy("Avgvi †`k")).toBe(true);
    expect(looksLikeBijoy("Avgvi `k")).toBe(true);
    for (const ok of [
      "আমার দেশ",
      "Hikvision",
      "WhatsApp",
      "© {year} {name}।",
      "NVR — PoE…",
      "Acme®",
    ])
      expect(looksLikeBijoy(ok), ok).toBe(false);
    expect(nonLatnFormat.test("{count, number, latn}টি")).toBe(false);
    expect(nonLatnFormat.test("{date, date, latn}")).toBe(false);
    for (const bad of [
      "{count, number}",
      "{count, number, integer}",
      "{d, date, long}",
      "{d,time}",
    ])
      expect(nonLatnFormat.test(bad), bad).toBe(true);
    expect(pluralPound.test("{count, plural, other {#টি পণ্য}}")).toBe(true);
    expect(pluralPound.test("অর্ডার #{id}")).toBe(false);
  });

  it("bn numbers and dates in messages use the latn formats (no Bangla digits)", () => {
    for (const [key, value] of bnMap) {
      expect(value, `${key}: use {count, number, latn} instead of #`).not.toMatch(pluralPound);
      expect(value, `${key}: add the latn format`).not.toMatch(nonLatnFormat);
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
