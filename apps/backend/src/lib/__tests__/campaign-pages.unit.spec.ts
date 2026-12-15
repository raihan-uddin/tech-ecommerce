import type { MedusaContainer } from "@medusajs/framework/types";
import {
  campaignImageUrls,
  campaignPagesProblem,
  publicCampaignPages,
  unknownHandle,
} from "../campaign-pages";

const campaign = (extra: object = {}) => ({
  slug: "eid-2027",
  category: "wifi-camera",
  products: ["cam-a", "cam-b"],
  ...extra,
});

/** A container whose product module knows these handles. */
function container(categories: string[], products: string[]) {
  const calls: unknown[] = [];
  const product = {
    listProductCategories: async (filter: { handle: string[] }) => {
      calls.push(filter);
      return categories.filter((h) => filter.handle.includes(h)).map((handle) => ({ handle }));
    },
    listProducts: async (filter: { handle: string[]; status: string }) => {
      calls.push(filter);
      return products.filter((h) => filter.handle.includes(h)).map((handle) => ({ handle }));
    },
  };
  return { scope: { resolve: () => product } as unknown as MedusaContainer, calls };
}

describe("campaign pages setting checks (issue 244)", () => {
  it("names the first unknown category or product handle", () => {
    const cats = new Set(["wifi-camera"]);
    const prods = new Set(["cam-a", "cam-b"]);
    expect(unknownHandle({ campaigns: [campaign()] }, cats, prods)).toBeNull();
    expect(unknownHandle({ campaigns: [campaign({ category: "typo" })] }, cats, prods)).toBe(
      'campaigns.0.category: no category has the handle "typo"',
    );
    expect(
      unknownHandle(
        { campaigns: [campaign(), campaign({ products: ["cam-a", "gone"] })] },
        cats,
        prods,
      ),
    ).toBe('campaigns.1.products.1: no published product has the handle "gone"');
  });

  it("checks only uploaded (https) photos", () => {
    expect(
      campaignImageUrls({
        campaigns: [
          campaign({ image: "https://media.shop.example/banners/eid.webp" }),
          campaign({ imageMobile: "/brand/banners/eid-m.webp" }),
        ],
      }),
    ).toEqual([{ where: "campaigns.0.image", url: "https://media.shop.example/banners/eid.webp" }]);
  });

  it("looks handles up once each, published products only, and refuses a foreign photo", async () => {
    const { scope, calls } = container(["wifi-camera"], ["cam-a", "cam-b"]);
    const value = { campaigns: [campaign(), campaign({ slug: "b", products: ["cam-a"] })] };
    expect(await campaignPagesProblem(scope, value, "https://media.shop.example")).toBeNull();
    expect(calls).toEqual([
      { handle: ["wifi-camera"] },
      { handle: ["cam-a", "cam-b"], status: "published" },
    ]);
    const foreign = { campaigns: [campaign({ image: "https://elsewhere.example/a.webp" })] };
    expect(await campaignPagesProblem(scope, foreign, "https://media.shop.example")).toContain(
      "campaigns.0.image",
    );
    const none = container([], []);
    expect(await campaignPagesProblem(none.scope, { campaigns: [] }, undefined)).toBeNull();
    expect(none.calls).toEqual([]);
  });

  it("publishes switched-on campaigns only; nothing saved = none", () => {
    expect(
      publicCampaignPages({ campaigns: [campaign(), campaign({ slug: "d", enabled: false })] }),
    ).toEqual({ campaigns: [campaign()] });
    expect(publicCampaignPages(null)).toEqual({ campaigns: [] });
    expect(publicCampaignPages({})).toEqual({ campaigns: [] });
  });
});
