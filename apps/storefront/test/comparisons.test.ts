import { describe, expect, it } from "vitest";
import {
  cheaper,
  comparisonIndexable,
  matchComparison,
  relatedComparisons,
  toComparisons,
  vsSpecRows,
} from "../src/lib/catalog/comparisons.ts";
import { comparisonUrls } from "../src/lib/sitemap.ts";

const row = (a: string, b: string, extra: Record<string, unknown> = {}) => ({
  path: `/compare/${a}-vs-${b}`,
  product_a: a,
  product_b: b,
  title_a: a.toUpperCase(),
  title_b: b.toUpperCase(),
  verdict: { en: "Buy A for X.", bn: "X-এর জন্য A কিনুন।" },
  author_name: "Rahim",
  author_url: null,
  updated_at: "2026-12-13T00:00:00.000Z",
  ...extra,
});

describe('"X vs Y" pages (issue 194)', () => {
  const list = toComparisons([row("tuf-f15", "loq-15"), row("tuf-f15", "nitro-5")]);

  it("keeps well-formed rows; only https author links", () => {
    expect(
      toComparisons([
        row("a", "a"),
        row("A B", "c"),
        row("a", "b", { verdict: { en: "" } }),
        row("a", "b", { author_url: "javascript:alert(1)" }),
        null,
      ]),
    ).toEqual([
      expect.objectContaining({ path: "/compare/a-vs-b", author: { name: "Rahim", url: null } }),
    ]);
    expect(toComparisons("nope")).toEqual([]);
  });

  it("canonical order shows the page; the reverse order redirects; anything else is not found", () => {
    expect(matchComparison(list, "tuf-f15-vs-loq-15")).toEqual({ comparison: list[0] });
    expect(matchComparison(list, "loq-15-vs-tuf-f15")).toEqual({
      redirect: "/compare/tuf-f15-vs-loq-15",
    });
    expect(matchComparison(list, "loq-15-vs-nitro-5")).toBeNull();
  });

  it("related: other pages sharing a product", () => {
    expect(relatedComparisons(list, list[0]!).map((c) => c.path)).toEqual([
      "/compare/tuf-f15-vs-nitro-5",
    ]);
  });

  it("indexable only when both products are", () => {
    expect(comparisonIndexable(false, false)).toBe(true);
    expect(comparisonIndexable(true, false)).toBe(false);
    expect(comparisonIndexable(false, true)).toBe(false);
  });

  it("sitemap lists only pages whose two products are indexable, in every locale", () => {
    const photo = { thumbnail: "https://media.test/a.jpg" };
    const urls = comparisonUrls(
      list,
      [
        { handle: "tuf-f15", ...photo },
        { handle: "loq-15", ...photo },
        { handle: "nitro-5", ...photo, metadata: { seo_noindex: true } },
      ],
      "https://shop.test",
      ["en", "bn"],
    );
    expect(urls.map((u) => u.loc)).toEqual([
      "https://shop.test/compare/tuf-f15-vs-loq-15",
      "https://shop.test/bn/compare/tuf-f15-vs-loq-15",
    ]);
    expect(urls[0]!.alternates).toMatchObject({
      en: "https://shop.test/compare/tuf-f15-vs-loq-15",
      bn: "https://shop.test/bn/compare/tuf-f15-vs-loq-15",
    });
  });

  it("spec rows: union by label, gaps where one does not say; the lower price wins", () => {
    expect(
      vsSpecRows(
        [
          { label: "GPU", value: "RTX 3050" },
          { label: "RAM", value: "16GB" },
        ],
        [
          { label: "gpu", value: "RTX 4060" },
          { label: "Weight", value: "2.4 kg" },
        ],
      ),
    ).toEqual([
      { label: "GPU", values: ["RTX 3050", "RTX 4060"] },
      { label: "RAM", values: ["16GB", null] },
      { label: "Weight", values: [null, "2.4 kg"] },
    ]);
    expect(cheaper(118500, 162000)).toBe(0);
    expect(cheaper(5, 3)).toBe(1);
    expect(cheaper(5, 5)).toBeUndefined();
    expect(cheaper(null, 5)).toBeUndefined();
  });
});
