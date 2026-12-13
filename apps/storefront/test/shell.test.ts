import { describe, expect, it } from "vitest";
import {
  buildCategoryTree,
  categoryIntro,
  categoryName,
  categoryProductCounts,
  descendantIds,
  href,
  STRIP_TILES,
  stripTiles,
  tabCategories,
  type CategoryRecord,
} from "../src/lib/catalog/categories.ts";
import {
  addressLine,
  footerAbout,
  ownL10n,
  pickL10n,
  type BusinessSettings,
} from "../src/lib/data/settings.ts";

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

describe("home category strip tiles (issue 963)", () => {
  // `tops` top-level categories, each with three children; products sit in the children.
  const store = (tops: number, flagged: string[] = []) => {
    const all: CategoryRecord[] = [];
    for (let t = 0; t < tops; t++) {
      all.push({
        id: `t${t}`,
        name: `Top ${t}`,
        handle: `t${t}`,
        parent_category_id: null,
        rank: t,
      });
      for (let c = 0; c < 3; c++) {
        const id = `t${t}c${c}`;
        all.push({ id, name: id, handle: id, parent_category_id: `t${t}`, rank: c });
      }
    }
    for (const c of all) if (flagged.includes(c.id)) c.metadata = { featured: true };
    return all;
  };
  const tiles = (all: CategoryRecord[], products: string[][]) =>
    tabCategories(buildCategoryTree(all, "en"), categoryProductCounts(all, products)).map(
      (c) => c.id,
    );

  it("counts a product once per category and once in each ancestor", () => {
    const counts = categoryProductCounts(cats, [["ip"], ["ip", "hd"], ["r"], ["gone"]]);
    expect(Object.fromEntries(counts)).toEqual({ ip: 2, hd: 1, c: 2, r: 1 });
  });

  it("7 top categories: the top level, then the sub-categories with the most products", () => {
    const products = [["t0c1"], ["t0c1"], ["t0c1"], ["t3c0"], ["t3c0"], ["t5c2"], ["t1c0"]];
    expect(tiles(store(7), products)).toEqual([
      ...["t0", "t1", "t2", "t3", "t4", "t5", "t6"],
      "t0c1",
      "t3c0",
      // One product each: the menu order decides.
      "t1c0",
      "t5c2",
    ]);
  });

  it("9 top categories: filled up to twelve, never with an empty sub-category", () => {
    const all = store(9);
    const products = all.filter((c) => c.parent_category_id).map((c) => [c.id]);
    const twelve = tiles(all, products);
    expect(twelve).toHaveLength(STRIP_TILES);
    expect(twelve.slice(9)).toEqual(["t0c0", "t0c1", "t0c2"]);
    expect(tiles(all, [["t4c1"]])).toHaveLength(10);
    expect(tiles(all, [])).toHaveLength(9);
  });

  it("12 or more top categories: the first twelve, no sub-categories", () => {
    expect(tiles(store(14), [["t0c0"]])).toEqual(Array.from({ length: 12 }, (_, i) => `t${i}`));
  });

  it("the strip itself is the top level only, in rank order, never a sub-category", () => {
    const all = store(9, ["t1c0"]);
    expect(stripTiles(buildCategoryTree(all, "en")).map((c) => c.id)).toEqual(
      Array.from({ length: 9 }, (_, i) => `t${i}`),
    );
    expect(stripTiles(buildCategoryTree(store(14), "en"))).toHaveLength(STRIP_TILES);
  });

  it("categories flagged in admin come first and are not repeated", () => {
    const all = store(3, ["t1", "t2c0"]);
    expect(tiles(all, [["t2c0"], ["t0c0"], ["t0c0"]])).toEqual(["t1", "t2c0", "t0c0"]);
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

  it("footer about (issue 945): the shop's text per language, else that language's tagline", () => {
    const tagline = { en: "CCTV & security", bn: "সিসিটিভি ও নিরাপত্তা" };
    const about = { en: "A CCTV shop in Dhaka.", bn: "ঢাকার একটি সিসিটিভির দোকান।" };
    expect(footerAbout({ tagline, about }, "en")).toBe(about.en);
    expect(footerAbout({ tagline, about }, "bn")).toBe(about.bn);
    // Seeded blank, or saved before the field existed: the tagline, as before.
    expect(footerAbout({ tagline, about: { en: "", bn: " " } }, "en")).toBe(tagline.en);
    expect(footerAbout({ tagline }, "bn")).toBe(tagline.bn);
    // Written in English only: /bn keeps its own tagline and never shows the English text.
    expect(footerAbout({ tagline, about: { en: about.en, bn: "" } }, "bn")).toBe(tagline.bn);
    expect(footerAbout({ tagline: { en: tagline.en }, about: { en: about.en } }, "bn")).toBe(
      undefined,
    );
    expect(footerAbout(null, "en")).toBeUndefined();
  });
});
