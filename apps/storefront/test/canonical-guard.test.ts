import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  resetCanonicalReports,
  usableCanonical,
  type CanonicalLookups,
} from "../src/lib/catalog/canonical-guard.ts";

// Issue 1324: a product's canonical override is dropped when its target is noindex, redirected to
// a successor or gone, so the page falls back to its own canonical.
const photo = "/media/x.jpg";
const products: Record<string, { thumbnail: string | null; metadata?: Record<string, unknown> }> = {
  fine: { thumbnail: photo },
  "no-photo": { thumbnail: null },
  hidden: { thumbnail: photo, metadata: { seo_noindex: true } },
  moved: {
    thumbnail: photo,
    metadata: {
      manufacturer_discontinued: true,
      redirect_to_successor: true,
      successor_id: "prod_2",
    },
  },
};
const look: CanonicalLookups = {
  isCategory: async (h) => h === "cctv-camera",
  product: async (h) => products[h] ?? null,
};

describe("usableCanonical", () => {
  beforeEach(resetCanonicalReports);

  it("keeps an override that points at an indexable product", async () => {
    expect(await usableCanonical("/fine", "this", look)).toBe("/fine");
    expect(await usableCanonical("/bn/fine", "this", look)).toBe("/bn/fine");
  });

  it("drops one that points at a noindex, redirected or missing product", async () => {
    const warn = vi.fn();
    for (const path of ["/hidden", "/no-photo", "/moved", "/gone", "/Typo"]) {
      expect(await usableCanonical(path, "this", look, warn), path).toBeNull();
    }
    expect(warn).toHaveBeenCalledTimes(5);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("/hidden is noindex"));
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("/moved is redirected"));
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("/gone is missing"));
  });

  it("logs a refused override once", async () => {
    const warn = vi.fn();
    await usableCanonical("/hidden", "this", look, warn);
    await usableCanonical("/hidden", "this", look, warn);
    await usableCanonical("/hidden", "other", look, warn);
    expect(warn).toHaveBeenCalledTimes(2);
  });

  it("keeps what it cannot judge: no override, itself, categories, the shop's own pages", async () => {
    expect(await usableCanonical(null, "this", look)).toBeNull();
    for (const path of ["/this", "/cctv-camera", "/cctv-camera/dahua", "/about", "/"]) {
      expect(await usableCanonical(path, "this", look), path).toBe(path);
    }
  });
});
