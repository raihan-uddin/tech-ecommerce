import { countSeoOverrides, hasSeoOverride } from "../seo-overrides";

describe("SEO override counts (issue 514)", () => {
  it("counts a row with any own SEO title or description, in either language", () => {
    expect(hasSeoOverride({ seo_title: "Own title" })).toBe(true);
    expect(hasSeoOverride({ seo_description_bn: "নিজের বিবরণ" })).toBe(true);
    expect(hasSeoOverride({ seo_title: "  ", needs_photo: true })).toBe(false);
    expect(hasSeoOverride(null)).toBe(false);
  });

  it("counts products, categories and brands separately", async () => {
    const graph = jest.fn(async ({ entity }: { entity: string }) => ({
      data:
        entity === "product"
          ? [{ metadata: { seo_title: "A" } }, { metadata: {} }, { metadata: null }]
          : [{ metadata: { seo_description: "C" } }, { metadata: { seo_title_bn: "ক" } }],
    }));
    const container = {
      resolve: (k: string) =>
        k === "query"
          ? { graph }
          : { listBrands: async () => [{ content: { seo_title: "B" } }, { content: null }] },
    } as never;
    expect(await countSeoOverrides(container)).toEqual({ products: 1, categories: 2, brands: 1 });
  });
});
