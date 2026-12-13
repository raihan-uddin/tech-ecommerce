import {
  filterCounts,
  indexabilityRow,
  inFilter,
  type IndexabilityProduct,
} from "../seo-indexability";
import { productIndexable } from "../storefront-revalidate";

const p = (over: Partial<IndexabilityProduct> = {}): IndexabilityProduct => ({
  id: "prod_1",
  title: "Bullet 4MP",
  handle: "bullet-4mp",
  status: "published",
  thumbnail: "https://cdn.example.com/a.jpg",
  metadata: {},
  ...over,
});

describe("SEO Center indexability (issue 511)", () => {
  it("a published product with a photo and no flag is indexable", () => {
    expect(indexabilityRow(p())).toEqual({
      id: "prod_1",
      title: "Bullet 4MP",
      handle: "bullet-4mp",
      indexable: true,
      reasons: [],
    });
  });

  it("gives every reason that keeps the page out of search", () => {
    expect(indexabilityRow(p({ status: "draft" })).reasons).toEqual(["draft"]);
    expect(indexabilityRow(p({ thumbnail: null })).reasons).toEqual(["no_photo"]);
    expect(indexabilityRow(p({ metadata: { needs_photo: true } })).reasons).toEqual(["no_photo"]);
    expect(indexabilityRow(p({ metadata: { seo_noindex: true } })).reasons).toEqual(["staff"]);
    expect(
      indexabilityRow(
        p({
          thumbnail: null,
          metadata: { seo_noindex: true, seo_noindex_auto: ["no_photo", "unapproved_copy"] },
        }),
      ).reasons,
    ).toEqual(["no_photo", "unapproved_copy"]);
    expect(
      indexabilityRow(p({ metadata: { seo_noindex: true, seo_noindex_auto: ["unchecked_copy"] } }))
        .reasons,
    ).toEqual(["unchecked_copy"]);
  });

  it("a loader flag whose only reason (no photo) is gone still hides the page", () => {
    expect(
      indexabilityRow(p({ metadata: { seo_noindex: true, seo_noindex_auto: ["no_photo"] } }))
        .reasons,
    ).toEqual(["staff"]);
  });

  it("matches the shop's rule: indexable exactly when published, with a photo and not flagged", () => {
    // Same cases as productIndexable (lib/storefront-revalidate.ts).
    for (const prod of [
      p(),
      p({ status: "draft" }),
      p({ thumbnail: null }),
      p({ metadata: { needs_photo: true } }),
      p({ metadata: { seo_noindex: true, seo_noindex_auto: ["no_photo"] } }),
    ]) {
      expect(indexabilityRow(prod).indexable).toBe(productIndexable(prod));
    }
  });

  it("counts per filter", () => {
    const rows = [p(), p({ thumbnail: null }), p({ metadata: { seo_noindex: true } })].map(
      indexabilityRow,
    );
    expect(filterCounts(rows)).toMatchObject({
      all: 3,
      indexable: 1,
      noindex: 2,
      no_photo: 1,
      staff: 1,
      draft: 0,
    });
    expect(rows.filter((r) => inFilter(r, "noindex")).map((r) => r.reasons)).toEqual([
      ["no_photo"],
      ["staff"],
    ]);
  });
});
