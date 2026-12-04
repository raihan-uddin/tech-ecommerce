import { describe, expect, it } from "vitest";
import {
  buildCategoryTree,
  categoryIntro,
  categoryName,
  descendantIds,
  href,
  type CategoryRecord,
} from "../src/lib/catalog/categories.ts";
import { addressLine, ownL10n, pickL10n, type BusinessSettings } from "../src/lib/data/settings.ts";

const cats: CategoryRecord[] = [
  { id: "r", name: "Recorder", handle: "recorder", parent_category_id: null, rank: 1 },
  {
    id: "c",
    name: "CCTV Camera",
    handle: "cctv-camera",
    parent_category_id: null,
    rank: 0,
    metadata: { icon: "camera", featured: true, name_bn: "সিসিটিভি ক্যামেরা" },
  },
  { id: "ip", name: "IP Camera", handle: "ip-camera", parent_category_id: "c", rank: 1 },
  {
    id: "hd",
    name: "HD Analog Camera",
    handle: "hd-analog-camera",
    parent_category_id: "c",
    rank: 0,
  },
  { id: "orphan", name: "Orphan", handle: "orphan", parent_category_id: "gone" },
];

describe("descendantIds", () => {
  const deep: CategoryRecord[] = [
    ...cats,
    { id: "dome", name: "Dome", handle: "dome", parent_category_id: "ip" },
    { id: "ptz", name: "PTZ", handle: "ptz", parent_category_id: "dome" },
  ];

  it("returns the category with its children, grandchildren and deeper levels", () => {
    expect(descendantIds(deep, "c").sort()).toEqual(["c", "dome", "hd", "ip", "ptz"]);
    expect(descendantIds(deep, "ip").sort()).toEqual(["dome", "ip", "ptz"]);
  });

  it("returns only the category itself when nothing is below it", () => {
    expect(descendantIds(deep, "r")).toEqual(["r"]);
  });
});

describe("buildCategoryTree", () => {
  it("orders top-level categories and children by rank, with nested paths", () => {
    const tree = buildCategoryTree(cats, "en");
    expect(tree.map((c) => c.path)).toEqual(["/cctv-camera", "/recorder"]);
    expect(tree[0]!.children.map((c) => c.path)).toEqual([
      "/cctv-camera/hd-analog-camera",
      "/cctv-camera/ip-camera",
    ]);
    expect(tree[0]).toMatchObject({ icon: "camera", featured: true });
    expect(tree[1]).toMatchObject({ icon: undefined, featured: false, children: [] });
  });

  it("drops children whose parent is missing (no URL for them)", () => {
    expect(JSON.stringify(buildCategoryTree(cats, "en"))).not.toContain("orphan");
  });

  it("uses the Bangla name on /bn when set, English otherwise", () => {
    expect(categoryName(cats[1]!, "bn")).toBe("সিসিটিভি ক্যামেরা");
    expect(categoryName(cats[1]!, "en")).toBe("CCTV Camera");
    expect(categoryName(cats[0]!, "bn")).toBe("Recorder");
  });

  it("category intro (issue 888): the client's text in its own language, or nothing", () => {
    const c = { ...cats[1]!, description: "  Cameras for every site. " };
    expect(categoryIntro(c, "en")).toBe("Cameras for every site.");
    expect(categoryIntro(c, "bn")).toBe("");
    expect(categoryIntro({ ...c, metadata: { description_bn: "সব জায়গার ক্যামেরা।" } }, "bn")).toBe(
      "সব জায়গার ক্যামেরা।",
    );
    expect(categoryIntro(cats[0]!, "en")).toBe("");
  });

  it("builds locale-prefixed hrefs", () => {
    expect(href("/cctv-camera/ip-camera", "en")).toBe("/cctv-camera/ip-camera");
    expect(href("/cctv-camera/ip-camera", "bn")).toBe("/bn/cctv-camera/ip-camera");
    expect(href("/", "bn")).toBe("/bn");
  });
});

describe("business settings helpers", () => {
  const s: BusinessSettings = {
    tagline: { en: "CCTV & security" },
    address: {
      en: {
        shop: "Shop 1",
        floor: "1st floor",
        building: "Tower",
        street: "1 Road",
        city: "Dhaka",
      },
      bn: { shop: "দোকান ১", city: "ঢাকা" },
    },
  };

  it("picks the locale and falls back to English", () => {
    expect(pickL10n(s.tagline, "bn")).toBe("CCTV & security");
    expect(pickL10n({ en: "x", bn: "য" }, "bn")).toBe("য");
    expect(pickL10n(undefined, "en")).toBeUndefined();
  });

  it("joins the address lines in order and skips empty parts", () => {
    expect(addressLine(s, "en")).toBe("Shop 1, 1st floor, Tower, 1 Road, Dhaka");
    expect(addressLine(s, "bn")).toBe("দোকান ১, ঢাকা");
    expect(addressLine({}, "en")).toBeUndefined();
  });

  it("an empty Bangla address falls back to the English one (pickup card on /bn)", () => {
    const empty: BusinessSettings = { address: { en: { shop: "Shop 1", city: "Dhaka" }, bn: {} } };
    expect(addressLine(empty, "bn")).toBe("Shop 1, Dhaka");
    expect(addressLine({ address: { en: { city: "Dhaka" }, bn: { city: " " } } }, "bn")).toBe(
      "Dhaka",
    );
  });

  it("the tagline has no English fallback: hidden on /bn when the Bangla one is empty", () => {
    expect(ownL10n(s.tagline, "bn")).toBeUndefined();
    expect(ownL10n({ en: "x", bn: " " }, "bn")).toBeUndefined();
    expect(ownL10n({ en: "x", bn: "য" }, "bn")).toBe("য");
    expect(ownL10n(s.tagline, "en")).toBe("CCTV & security");
  });
});
