import { describe, expect, it } from "vitest";
import { matchTier, rankMatches, type RankInput } from "../src/lib/catalog/search-rank.ts";

// The search fallback's relevance (no index): owner report, "cc" and "cct" showed CCA cables and
// camera stands before CCTV cameras.

const item = (title: string, extra: Partial<RankInput> = {}): RankInput => ({
  title,
  categoryNames: [],
  inStock: true,
  hasPhoto: true,
  hasPrice: true,
  ...extra,
});

const camera = item("Dahua 2MP Bullet Camera", {
  categoryNames: ["CCTV Camera", "সিসিটিভি ক্যামেরা"],
});
const cable = item("Hikvision DS-1LN6UU/CCA Cat 6 U/UTP Network Cable", {
  model: "DS-1LN6UU/CCA",
  categoryNames: ["Network Cable"],
});
const stand = item("CCTV Camera Wall Mount Stand", { categoryNames: ["Accessories"] });
const accessory = item("Camera Accessories Kit", { categoryNames: ["Accessories"] });
const catalogue = [cable, stand, accessory, camera];
const titles = (q: string) => rankMatches(catalogue, q, (x) => x).map((x) => x.title);

describe("search fallback relevance", () => {
  it('"cc", "cct", "cctv": the CCTV camera first', () => {
    for (const q of ["cc", "cct", "cctv"]) expect([q, titles(q)[0]]).toEqual([q, camera.title]);
  });

  it("a short query matches at word starts only: no 'accessories' for \"cc\"", () => {
    expect(titles("cc")).not.toContain(accessory.title);
    expect(titles("cc")).toEqual([camera.title, cable.title, stand.title]);
    // Longer queries keep the Store API's inside-word matches, ranked last.
    expect(matchTier(accessory, "cessor")).toBe(3);
  });

  it("a model number: that product first", () => {
    for (const q of ["DS-1LN6UU/CCA", "ds-1ln6uu", "DS1LN6UU"]) {
      expect([q, titles(q)[0]]).toEqual([q, cable.title]);
    }
  });

  it("a Bangla query: by the Bangla category name", () => {
    expect(titles("সিসিটিভি")[0]).toBe(camera.title);
    expect(titles("ক্যামেরা")[0]).toBe(camera.title);
  });

  it("within a tier: in stock, then with a photo and a price, else the given order", () => {
    const a = item("Camera A", { categoryNames: ["CCTV Camera"], inStock: false });
    const b = item("Camera B", { categoryNames: ["CCTV Camera"], hasPhoto: false });
    const c = item("Camera C", { categoryNames: ["CCTV Camera"] });
    expect(rankMatches([a, b, c], "cctv", (x) => x).map((x) => x.title)).toEqual([
      "Camera C",
      "Camera B",
      "Camera A",
    ]);
  });
});
