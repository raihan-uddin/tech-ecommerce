import { describe, expect, it } from "vitest";
import { pageAlternates } from "../src/i18n/alternates.ts";
import { buildCategoryTree, categoriesWithProducts } from "../src/lib/catalog/categories.ts";
import { categoryUrls, pageUrls, productUrls, type SitemapUrl } from "../src/lib/sitemap.ts";

// hreflang rules (#258, #539, technical-seo-spec §3): a bn alternate exists only when the bn page
// exists and is indexable, and every set is reciprocal (each member lists the same full set and
// is itself in the sitemap).

const origin = "https://shop.test";
const both = ["en", "bn"] as const;
const doc = (status: string) => ({ title: "T", status, body: "" });

const records = [
  { id: "c1", name: "CCTV Camera", handle: "cctv-camera", parent_category_id: null },
  { id: "c2", name: "IP Camera", handle: "ip-camera", parent_category_id: "c1" },
];

const all: SitemapUrl[] = [
  ...pageUrls(origin, both, [
    { path: "/privacy", docs: { en: doc("approved"), bn: doc("approved") } },
    // bn not translated yet / still a draft: no bn URL, no bn alternate.
    { path: "/terms", docs: { en: doc("approved"), bn: doc("draft") } },
    { path: "/about", docs: { en: doc("approved") } },
    // English still a draft but bn approved: no set, bn stands alone.
    { path: "/returns", docs: { en: doc("draft"), bn: doc("approved") } },
  ]),
  ...categoryUrls(
    buildCategoryTree(records, "en"),
    origin,
    both,
    categoriesWithProducts(records, ["c2"]),
  ),
  ...productUrls([{ handle: "cam", thumbnail: "/a.webp" }], origin, both, new Set()),
];

describe("sitemap hreflang sets", () => {
  const byLoc = new Map(all.map((u) => [u.loc, u]));
  const withSets = all.filter((u) => u.alternates);

  it("there are sets to check, and untranslated pages have none", () => {
    expect(withSets.length).toBeGreaterThan(4);
    for (const path of ["/terms", "/about", "/cam"]) {
      expect(byLoc.get(`${origin}${path}`)?.alternates).toBeUndefined();
      expect(byLoc.has(`${origin}/bn${path}`)).toBe(false);
    }
  });

  it("every set is reciprocal: self-listed, every member in the sitemap with the same set", () => {
    for (const u of withSets) {
      const set = u.alternates!;
      expect(Object.values(set)).toContain(u.loc);
      for (const href of Object.values(set)) {
        const member = byLoc.get(href);
        expect(member, `${href} (from ${u.loc}) is not in the sitemap`).toBeDefined();
        expect(member!.alternates).toEqual(set);
      }
    }
  });

  it("x-default is the English URL; bn members live under /bn; en members do not", () => {
    for (const { alternates: set } of withSets) {
      expect(set!["x-default"]).toBe(set!.en);
      expect(new URL(set!.bn!).pathname).toMatch(/^\/bn(\/|$)/);
      expect(new URL(set!.en!).pathname).not.toMatch(/^\/bn(\/|$)/);
    }
  });

  it("a lone bn page has no hreflang set (nothing to pair with)", () => {
    expect(byLoc.get(`${origin}/bn/returns`)).toEqual({ loc: `${origin}/bn/returns` });
  });
});

describe("page head hreflang matches the sitemap", () => {
  it("both locales of a translated page carry the same set, each self-canonical", () => {
    const en = pageAlternates("/privacy", "en", origin, both);
    const bn = pageAlternates("/privacy", "bn", origin, both);
    expect(en?.languages).toEqual(bn?.languages);
    expect(en?.languages).toEqual(byLoc("/privacy"));
    expect(en?.canonical).toBe(`${origin}/privacy`);
    expect(bn?.canonical).toBe(`${origin}/bn/privacy`);
  });

  it("an untranslated page (only en indexable) has no set at all, in either locale", () => {
    expect(pageAlternates("/terms", "en", origin, ["en"])?.languages).toBeUndefined();
    expect(pageAlternates("/terms", "bn", origin, ["en"])?.languages).toBeUndefined();
  });
});

function byLoc(path: string) {
  return all.find((u) => u.loc === `${origin}${path}`)!.alternates;
}
