import { canonicalTargetProblem, sameSiteCanonical } from "../seo-canonical";

// Issue 304: a canonical override is a path on this site; a full URL of this shop is kept as
// its path, anything else is left for the shared rule to refuse.
describe("sameSiteCanonical", () => {
  const domains = ["shop.example.com"];
  const staging = "https://staging.shop.example.com";

  it("a full URL of this shop becomes its path", () => {
    expect(sameSiteCanonical("https://shop.example.com/dahua-ipc", domains, staging)).toBe(
      "/dahua-ipc",
    );
    expect(sameSiteCanonical(" https://www.shop.example.com/bn/x ", domains, staging)).toBe(
      "/bn/x",
    );
    expect(sameSiteCanonical("https://staging.shop.example.com/x", domains, staging)).toBe("/x");
  });

  it("other domains, queries, fragments and paths are left as they are", () => {
    for (const v of [
      "https://evil.example/x",
      "https://shop.example.com.evil.example/x",
      "https://shop.example.com/x?utm=1",
      "https://shop.example.com/x#top",
      "https://user:pw@shop.example.com/x",
      "/already-a-path",
      "",
      5,
    ]) {
      expect(sameSiteCanonical(v, domains, staging)).toBe(v);
    }
  });
});

// Issue 1324: the admin warns about a canonical whose target is noindex, redirected or missing.
describe("canonicalTargetProblem", () => {
  const photo = "/media/x.jpg";
  const products: Record<string, Record<string, unknown>> = {
    fine: { handle: "fine", status: "published", thumbnail: photo },
    "no-photo": { handle: "no-photo", status: "published", thumbnail: null },
    hidden: {
      handle: "hidden",
      status: "published",
      thumbnail: photo,
      metadata: { seo_noindex: true },
    },
    draft: { handle: "draft", status: "draft", thumbnail: photo },
    moved: {
      handle: "moved",
      status: "published",
      thumbnail: photo,
      metadata: {
        manufacturer_discontinued: true,
        redirect_to_successor: true,
        successor_id: "prod_2",
      },
    },
  };
  const container = {
    resolve: (key: string) =>
      key === "product"
        ? {
            listProductCategories: async (f: { handle: string }) =>
              f.handle === "cctv-camera" ? [{ id: "cat_1" }] : [],
          }
        : {
            graph: async ({ filters }: { filters: { handle: string } }) => ({
              data: products[filters.handle] ? [products[filters.handle]] : [],
            }),
          },
  } as never;
  const check = (path: string, own?: string) => canonicalTargetProblem(container, path, own);

  it("is fine for a published, indexable product", async () => {
    expect(await check("/fine")).toBeNull();
    expect(await check("/bn/fine")).toBeNull();
  });

  it("names a noindex, redirected or missing target", async () => {
    expect(await check("/hidden")).toBe("noindex");
    expect(await check("/no-photo")).toBe("noindex");
    expect(await check("/moved")).toBe("redirected");
    expect(await check("/gone")).toBe("missing");
    expect(await check("/draft")).toBe("missing");
  });

  it("leaves categories, the shop's own pages, deeper paths and the page itself alone", async () => {
    for (const path of ["/cctv-camera", "/about", "/", "/cctv-camera/dahua"]) {
      expect(await check(path)).toBeNull();
    }
    expect(await check("/hidden", "hidden")).toBeNull();
  });
});
