import { describe, expect, it } from "vitest";
import {
  cheaper,
  comparisonIndexable,
  hasWrittenContent,
  matchComparison,
  readMinutes,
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

const written = {
  content: {
    a: {
      pros: { en: ["Cheaper", " "], bn: ["সস্তা"] },
      cons: { en: ["Heavier"], bn: [] },
      best_for: { en: "Students", bn: "" },
      badge: "best_value",
    },
    b: { pros: { en: [], bn: [] }, badge: "best_performance" },
    our_verdict: { en: "Buy the LOQ for games.", bn: "" },
    author_role: { en: "Laptop technician", bn: "ল্যাপটপ টেকনিশিয়ান" },
    author_bio: { en: "", bn: "" },
  },
};

describe('"X vs Y" pages (issue 194)', () => {
  const list = toComparisons([
    row("tuf-f15", "loq-15", written),
    row("tuf-f15", "nitro-5", written),
  ]);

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

  it("an author name that cannot be shown is no name: the page signs as the shop (issue 1736)", () => {
    for (const author_name of ["staff@example.test", "Rahim (staff@example.test)", "", null]) {
      expect(toComparisons([row("a", "b", { author_name })])[0]!.author.name).toBeNull();
    }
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

  it("written content: parsed, blank lines dropped, unknown badges ignored; none = null", () => {
    const c = list[0]!.content!;
    expect(c.a.pros).toEqual({ en: ["Cheaper"], bn: ["সস্তা"] });
    expect(c.a.bestFor).toEqual({ en: "Students", bn: "" });
    expect(c.a.badge).toBe("best_value");
    expect(c.b).toEqual({
      pros: { en: [], bn: [] },
      cons: { en: [], bn: [] },
      bestFor: { en: "", bn: "" },
      badge: "best_performance",
    });
    expect(c.authorRole.bn).toBe("ল্যাপটপ টেকনিশিয়ান");
    const [plain, odd] = toComparisons([
      row("a", "b"),
      row("c", "d", { content: { a: { badge: "cheapest" }, our_verdict: "x" } }),
    ]);
    expect(plain!.content).toBeNull();
    expect(hasWrittenContent(plain!)).toBe(false);
    expect(odd!.content!.a.badge).toBeNull();
    expect(hasWrittenContent(odd!)).toBe(false);
    expect(hasWrittenContent(list[0]!)).toBe(true);
  });

  it("indexable only once written and while both products are", () => {
    expect(comparisonIndexable(false, false, true)).toBe(true);
    expect(comparisonIndexable(false, false, false)).toBe(false);
    expect(comparisonIndexable(true, false, true)).toBe(false);
    expect(comparisonIndexable(false, true, true)).toBe(false);
  });

  it("read time: about 200 words a minute, at least 1", () => {
    expect(readMinutes(["", "a few words"])).toBe(1);
    expect(readMinutes([Array(500).fill("word").join(" ")])).toBe(3);
  });

  it("sitemap lists only written pages whose two products are indexable, in every locale", () => {
    const photo = { thumbnail: "https://media.test/a.jpg" };
    const urls = comparisonUrls(
      [...list, ...toComparisons([row("tuf-f15", "ideapad-3")])],
      [
        { handle: "tuf-f15", ...photo },
        { handle: "loq-15", ...photo },
        { handle: "nitro-5", ...photo, metadata: { seo_noindex: true } },
        { handle: "ideapad-3", ...photo },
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

  it("spec rows: a number attribute with a rule has a winner; no rule, no winner", () => {
    const mp = (n: number, better?: "higher" | "lower") => ({
      label: "Resolution",
      value: `${n} MP`,
      number: n,
      ...(better ? { better } : {}),
    });
    const w = (n: number) => ({
      label: "Weight",
      value: `${n} kg`,
      number: n,
      better: "lower" as const,
    });
    expect(vsSpecRows([mp(4, "higher"), w(2.4)], [mp(2, "higher"), w(2.1)])).toEqual([
      { label: "Resolution", values: ["4 MP", "2 MP"], winner: 0 },
      { label: "Weight", values: ["2.4 kg", "2.1 kg"], winner: 1 },
    ]);
    // Equal, no rule, or only one side has a number: no winner.
    expect(vsSpecRows([mp(4, "higher")], [mp(4, "higher")])[0]).not.toHaveProperty("winner");
    expect(vsSpecRows([mp(4)], [mp(2)])[0]).not.toHaveProperty("winner");
    expect(
      vsSpecRows([mp(4, "higher")], [{ label: "Resolution", value: "2 MP" }])[0],
    ).not.toHaveProperty("winner");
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
