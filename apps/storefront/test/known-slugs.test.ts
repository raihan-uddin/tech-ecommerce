import { afterEach, describe, expect, it, vi } from "vitest";
import { fixtureCatalogue } from "./fixtures/cms-catalogue.ts";

// The proxy's known guide, author and showroom slugs (issue 1484): set by the reads the pages
// already make, so a made-up slug can go to the per-request twin.

vi.mock("next/cache", () => ({ unstable_cache: (fn: () => unknown) => fn }));
vi.mock("../src/payload/enabled.ts", () => ({ cmsEnabled: () => true, shopReadsCms: () => false }));
vi.mock("payload", () => ({
  getPayload: async () => ({ find: async () => ({ docs: [] }) }),
}));
vi.mock("@payload-config", () => ({ default: {} }));
const mapCatalogue = vi.fn();
vi.mock("../src/lib/cms/map.ts", () => ({ mapCatalogue }));
const getBusinessSettings = vi.fn();
vi.mock("../src/lib/data/settings.ts", async (original) => ({
  ...(await original<typeof import("../src/lib/data/settings.ts")>()),
  getBusinessSettings,
}));

const { knownGuidesOf } = await import("../src/lib/cms/present.ts");
const { guideCatalogue } = await import("../src/lib/data/cms.ts");
const { loadShowroom } = await import("../src/lib/showrooms-page.ts");
const { knownGuides, knownStores, resetKnownSlugs } = await import("../src/lib/known-slugs.ts");

afterEach(() => {
  resetKnownSlugs();
  vi.restoreAllMocks();
});

describe("knownGuidesOf", () => {
  it("lists every post and author slug and each listing's page count", () => {
    const known = knownGuidesOf(fixtureCatalogue());
    expect([...known.guides].sort()).toEqual(
      [
        "best-2mp-cameras",
        "nvr-vs-xvr",
        "dahua-4mp-review",
        "install-a-camera",
        "poe-switch-news",
        "december-deals",
        "how-we-test",
        "night-vision",
      ].sort(),
    );
    expect([...known.authors]).toEqual(["staff"]);
    // Eight articles: a hero and six cards on page 1, the eighth on page 2 (English; Bangla has 1).
    expect(known.pages.get("all")).toBe(2);
    expect(known.pages.get("buying-guide")).toBe(1);
    expect(known.pages.get("methodology")).toBe(1);
  });
});

describe("guideCatalogue", () => {
  it("sets the known guides from each successful read, keeps them and the guides when a read fails", async () => {
    expect(knownGuides()).toBeNull();
    mapCatalogue.mockReturnValueOnce(fixtureCatalogue());
    await guideCatalogue();
    expect(knownGuides()?.guides.has("night-vision")).toBe(true);
    vi.spyOn(console, "error").mockImplementation(() => {});
    mapCatalogue.mockImplementationOnce(() => {
      throw new Error("db down");
    });
    expect(await guideCatalogue()).toEqual(fixtureCatalogue());
    expect(knownGuides()?.guides.has("night-vision")).toBe(true);
  });
});

describe("loadShowroom", () => {
  it("sets the known showroom slug, keeps it while settings cannot load", async () => {
    expect(knownStores()).toBeNull();
    getBusinessSettings.mockResolvedValueOnce({
      address: { en: { area: "Mirpur", city: "Dhaka" }, bn: { city: "ঢাকা" } },
    });
    await loadShowroom("en");
    expect([...knownStores()!]).toEqual(["mirpur"]);
    getBusinessSettings.mockResolvedValueOnce(null);
    await loadShowroom("en");
    expect([...knownStores()!]).toEqual(["mirpur"]);
  });

  it("knows no showroom when the shop has no address", async () => {
    getBusinessSettings.mockResolvedValueOnce({});
    await loadShowroom("en");
    expect(knownStores()?.size).toBe(0);
  });
});
