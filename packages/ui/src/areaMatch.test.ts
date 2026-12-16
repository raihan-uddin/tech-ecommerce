import { describe, expect, it } from "vitest";
import { exactArea, filterAreas, normalizeArea } from "./areaMatch.ts";
import { areasFor } from "./data/bd-areas.ts";

// Options as the storefront builds them: English name as the value, the other language as `alt`.
const options = (district: string, locale: "en" | "bn") => {
  const en = areasFor(district, "en");
  const bn = areasFor(district, "bn");
  return (locale === "en" ? en : bn).map((o, i) => ({
    value: en[i]!.label,
    label: o.label,
    alt: (locale === "en" ? bn : en)[i]!.label,
  }));
};

// Issue 1297: the searchable upazila / thana field.
describe("normalizeArea", () => {
  it("ignores case, spaces and punctuation", () => {
    expect(normalizeArea("  Barishal Sadar (Kotwali) ")).toBe(normalizeArea("barishalsadarkotwali"));
    expect(normalizeArea("Cox's Bazar")).toBe(normalizeArea("coxs bazar"));
  });

  it("reads Bangla digits as Latin", () => {
    expect(normalizeArea("মিরপুর ১০")).toBe(normalizeArea("মিরপুর 10"));
  });

  it("folds the Kotwali spellings together", () => {
    const key = normalizeArea("Kotwali");
    expect(normalizeArea("Kotowali")).toBe(key);
    expect(normalizeArea("KOTWALI")).toBe(key);
    const bn = normalizeArea("কোতোয়ালী");
    expect(normalizeArea("কোতয়ালী")).toBe(bn);
    expect(normalizeArea("কোতোয়ালি")).toBe(bn);
  });

  it("folds common Bangla letter swaps", () => {
    expect(normalizeArea("লবণচরা")).toBe(normalizeArea("লবনচড়া"));
    expect(normalizeArea("টুংগীপাড়া")).toBe(normalizeArea("টুঙ্গিপাড়া"));
    expect(normalizeArea("কাঁঠালিয়া")).toBe(normalizeArea("কাঠালিয়া"));
  });

  it("keeps different names apart", () => {
    expect(normalizeArea("Mirpur")).not.toBe(normalizeArea("Mirsharai"));
    expect(normalizeArea("মুলাদী")).not.toBe(normalizeArea("মেহেন্দিগঞ্জ"));
  });
});

describe("filterAreas", () => {
  it("finds Mirpur Model in Dhaka from part of the English or Bangla name", () => {
    expect(filterAreas(options("dhaka", "en"), "mir").map((o) => o.value)).toContain(
      "Mirpur Model",
    );
    expect(filterAreas(options("dhaka", "en"), "মিরপুর").map((o) => o.value)).toContain(
      "Mirpur Model",
    );
    expect(filterAreas(options("dhaka", "bn"), "mir").map((o) => o.label)).toContain(
      "মিরপুর মডেল",
    );
  });

  it("keeps the list order and returns everything for empty text", () => {
    const all = options("dhaka", "en");
    expect(filterAreas(all, " ")).toEqual(all);
    const hits = filterAreas(all, "a");
    expect(hits).toEqual(all.filter((o) => hits.includes(o)));
  });

  it("matches the Kotwali variants in every district that has one", () => {
    for (const d of ["dhaka", "chattogram", "khulna", "rangpur"]) {
      for (const typed of ["kotowali", "কোতয়ালী", "কোতোয়ালী"]) {
        expect(filterAreas(options(d, "en"), typed).map((o) => o.value)).toContain("Kotwali");
      }
    }
  });

  it("finds nothing for a name that is not on the list", () => {
    expect(filterAreas(options("dhaka", "en"), "Atlantis")).toEqual([]);
  });
});

describe("exactArea", () => {
  it("names the listed option typed in either language", () => {
    expect(exactArea(options("barishal", "en"), "muladi")?.value).toBe("Muladi");
    expect(exactArea(options("barishal", "en"), "মুলাদি")?.value).toBe("Muladi");
    expect(exactArea(options("barishal", "bn"), " MULADI ")?.label).toBe("মুলাদী");
    expect(exactArea(options("rangpur", "en"), "Kotowali")?.value).toBe("Kotwali");
  });

  it("needs the whole name", () => {
    expect(exactArea(options("barishal", "en"), "mula")).toBeUndefined();
    expect(exactArea(options("dhaka", "en"), "Mirpur")).toBeUndefined();
    expect(exactArea(options("dhaka", "en"), "")).toBeUndefined();
  });
});
