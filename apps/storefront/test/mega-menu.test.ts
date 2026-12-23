import { describe, expect, it } from "vitest";
import { buildCategoryTree, type CategoryRecord } from "../src/lib/catalog/categories.ts";
import { listedProducts } from "../src/lib/catalog/listing.ts";
import {
  buildMegaMenus,
  MAX_MENU_BRANDS,
  menuBrandPath,
  panelMenu,
  splitPanelColumns,
  type MegaMenuBrand,
  type MegaMenuLabels,
  type MegaMenuProduct,
  type MenuPromoConfig,
} from "../src/lib/catalog/mega-menu.ts";

const labels: MegaMenuLabels = {
  categories: "Categories",
  moreCategories: "More categories",
  topBrands: "Top brands",
  browse: "Browse",
  inStock: "In stock",
  newest: "New arrivals",
  priceLow: "Price: Low to High",
  priceHigh: "Price: High to Low",
  help: "Help & guides",
  summaryFull: (count, brands) => `${count} products across ${brands} brands`,
  summaryCount: (count, category) => `${count} products in ${category}`,
  summarySubs: (count) => `${count} subcategories`,
};

const cats: CategoryRecord[] = [
  {
    id: "cam",
    name: "Cameras",
    handle: "cameras",
    parent_category_id: null,
    rank: 0,
    metadata: { name_bn: "ক্যামেরা" },
  },
  { id: "ip", name: "IP Camera", handle: "ip-camera", parent_category_id: "cam", rank: 0 },
  { id: "wifi", name: "Wi-Fi Camera", handle: "wifi-camera", parent_category_id: "cam", rank: 1 },
  { id: "empty-top", name: "Empty Top", handle: "empty-top", parent_category_id: null, rank: 1 },
];

const brands: MegaMenuBrand[] = [
  { handle: "alpha", name: "Alpha" },
  { handle: "beta", name: "Beta" },
  { handle: "gamma", name: "Gamma" },
  { handle: "delta", name: "Delta" },
  { handle: "epsilon", name: "Epsilon" },
  { handle: "zeta", name: "Zeta" },
  { handle: "eta", name: "Eta" },
];

describe("buildMegaMenus (issue 878)", () => {
  it("builds grouped columns with counts, ranked brands, filter landing URLs and footer summary", () => {
    const products: MegaMenuProduct[] = [
      { categories: [{ id: "ip" }], brand: { handle: "beta" } },
      { categories: [{ id: "ip" }], brand: { handle: "beta" } },
      { categories: [{ id: "wifi" }], brand: { handle: "alpha" } },
      // Unknown brand is ignored from Top Brands but still counted in category totals.
      { categories: [{ id: "ip" }], brand: { handle: "ghost" } },
    ];
    const menus = buildMegaMenus({
      categories: cats,
      tree: buildCategoryTree(cats, "en"),
      products,
      brands,
      filterPages: [
        { category: "cameras", brand: "beta", intro: { en: "Beta cameras", bn: "বিটা" } },
      ],
      menuPromos: [],
      helpLinks: [{ label: "How to Buy", href: "/how-to-buy" }],
      locale: "en",
      labels,
    });

    // Top-level without children gets no panel.
    expect(menus["empty-top"]).toBeUndefined();

    const cam = menus["cam"]!;
    expect(cam.columns.map((c) => c.heading)).toEqual([
      "Categories",
      "Top brands",
      "Browse",
      "Help & guides",
    ]);
    expect(cam.columns[0]!.links).toEqual([
      { label: "IP Camera", href: "/cameras/ip-camera", count: 3 },
      { label: "Wi-Fi Camera", href: "/cameras/wifi-camera", count: 1 },
    ]);
    // Beta has 2 products + curated filter page; Alpha has 1 product -> /brand/alpha.
    expect(cam.columns[1]!.links).toEqual([
      { label: "Beta", href: "/cameras/beta", count: 2 },
      { label: "Alpha", href: "/brand/alpha", count: 1 },
    ]);
    expect(cam.columns[2]!.links.map((l) => l.href)).toEqual([
      "/cameras?in_stock=1",
      "/cameras?sort=newest",
      "/cameras?sort=price_asc",
      "/cameras?sort=price_desc",
    ]);
    expect(cam.promo).toBeNull();
    expect(cam.summary).toBe("4 products across 2 brands");
  });

  it("caps Top Brands at MAX_MENU_BRANDS without linking to a missing /brands page", () => {
    const products: MegaMenuProduct[] = brands.map((b) => ({
      categories: [{ id: "ip" }],
      brand: { handle: b.handle },
    }));
    const menus = buildMegaMenus({
      categories: cats,
      tree: buildCategoryTree(cats, "en"),
      products,
      brands,
      filterPages: [],
      menuPromos: [],
      helpLinks: [],
      locale: "en",
      labels,
    });

    const brandCol = menus["cam"]!.columns.find((c) => c.heading === "Top brands")!;
    expect(brandCol.links).toHaveLength(MAX_MENU_BRANDS);
    expect(brandCol.links.every((l) => l.href.startsWith("/brand/"))).toBe(true);
  });

  it("folds overflowing sub-category groups into More categories so no category ever vanishes", () => {
    const groups = ["Group A", "Group B", "Group C", "Group D", "Group E", "Group F"];
    const largeTree: CategoryRecord[] = [
      { id: "root", name: "Root", handle: "root", parent_category_id: null, rank: 0 },
      ...groups.map((g, i) => ({
        id: `c${i}`,
        name: `Cat ${i}`,
        handle: `cat-${i}`,
        parent_category_id: "root",
        rank: i,
        metadata: { menu_group: g },
      })),
    ];

    // Without promo tile: cap is 5 columns (4 named groups + 1 "More categories" holding the rest).
    const noPromo = buildMegaMenus({
      categories: largeTree,
      tree: buildCategoryTree(largeTree, "en"),
      products: [],
      brands: [],
      filterPages: [],
      menuPromos: [],
      helpLinks: [{ label: "Help", href: "/help" }],
      locale: "en",
      labels,
    })["root"]!;
    expect(noPromo.columns).toHaveLength(5);
    expect(noPromo.columns.map((c) => c.heading)).toEqual([
      "Group A",
      "Group B",
      "Group C",
      "Group D",
      "More categories",
    ]);
    expect(noPromo.columns.flatMap((c) => c.links.map((l) => l.href))).toEqual([
      "/root/cat-0",
      "/root/cat-1",
      "/root/cat-2",
      "/root/cat-3",
      "/root/cat-4",
      "/root/cat-5",
    ]);

    // With promo tile: cap is 4 columns (3 named groups + 1 "More categories" holding groups D–F).
    const withPromo = buildMegaMenus({
      categories: largeTree,
      tree: buildCategoryTree(largeTree, "en"),
      products: [],
      brands: [],
      filterPages: [],
      menuPromos: [
        {
          menuCategory: "root",
          category: "cat-0",
          title: { en: "Featured" },
          cta: { en: "Shop" },
        },
      ],
      helpLinks: [{ label: "Help", href: "/help" }],
      locale: "en",
      labels,
    })["root"]!;
    expect(withPromo.promo).not.toBeNull();
    expect(withPromo.columns).toHaveLength(4);
    expect(withPromo.columns.map((c) => c.heading)).toEqual([
      "Group A",
      "Group B",
      "Group C",
      "More categories",
    ]);
    expect(withPromo.columns.flatMap((c) => c.links.map((l) => l.href))).toEqual([
      "/root/cat-0",
      "/root/cat-1",
      "/root/cat-2",
      "/root/cat-3",
      "/root/cat-4",
      "/root/cat-5",
    ]);
  });

  it("brand links: the category's curated brand page when it exists, else the brand page", () => {
    const pages = [
      { category: "cameras", brand: "beta", intro: { en: "Beta cameras", bn: "বিটা" } },
      { category: "ip-camera", brand: "alpha", intro: { en: "Alpha IP", bn: "আলফা" } },
    ];
    const cameras = { handle: "cameras", path: "/cameras" };
    expect(menuBrandPath(cameras, "beta", pages)).toBe("/cameras/beta");
    // A landing page of another category does not count: never a 404 under this category.
    expect(menuBrandPath(cameras, "alpha", pages)).toBe("/brand/alpha");
    expect(menuBrandPath(cameras, "gamma", [])).toBe("/brand/gamma");

    // Every brand link of a panel follows the rule, in /bn too; never a `?brand=` filter URL.
    const menus = buildMegaMenus({
      categories: cats,
      tree: buildCategoryTree(cats, "bn"),
      products: ["alpha", "beta", "gamma"].map((handle) => ({
        categories: [{ id: "ip" }],
        brand: { handle },
      })),
      brands,
      filterPages: pages,
      menuPromos: [],
      helpLinks: [],
      locale: "bn",
      labels,
    });
    const col = menus["cam"]!.columns.find((c) => c.heading === "Top brands")!;
    expect(col.links.map((l) => l.href)).toEqual([
      "/bn/brand/alpha",
      "/bn/cameras/beta",
      "/bn/brand/gamma",
    ]);
  });

  it("resolves promo tiles only when the target category exists, and localizes to /bn", () => {
    const promos: MenuPromoConfig[] = [
      {
        menuCategory: "cameras",
        category: "wifi-camera",
        eyebrow: { en: "Home", bn: "বাসা" },
        title: { en: "Wi-Fi cameras", bn: "Wi-Fi ক্যামেরা" },
        cta: { en: "Shop Wi-Fi", bn: "Wi-Fi দেখুন" },
      },
    ];
    const bnMenus = buildMegaMenus({
      categories: cats,
      tree: buildCategoryTree(cats, "bn"),
      products: [],
      brands: [],
      filterPages: [],
      menuPromos: promos,
      helpLinks: [],
      locale: "bn",
      labels,
    });

    expect(bnMenus["cam"]!.promo).toEqual({
      eyebrow: "বাসা",
      title: "Wi-Fi ক্যামেরা",
      cta: { label: "Wi-Fi দেখুন", href: "/bn/cameras/wifi-camera" },
    });
    expect(bnMenus["cam"]!.summary).toBe("2 subcategories");

    // Missing target category -> promo omitted (never a dead link).
    const missingPromo: MenuPromoConfig[] = [
      {
        menuCategory: "cameras",
        category: "does-not-exist",
        title: { en: "Ghost" },
        cta: { en: "Shop" },
      },
    ];
    const noPromo = buildMegaMenus({
      categories: cats,
      tree: buildCategoryTree(cats, "en"),
      products: [],
      brands: [],
      filterPages: [],
      menuPromos: missingPromo,
      helpLinks: [],
      locale: "en",
      labels,
    });
    expect(noPromo["cam"]!.promo).toBeNull();
  });

  it("groups children by metadata.menu_group when present", () => {
    const grouped: CategoryRecord[] = [
      { id: "top", name: "Top", handle: "top", parent_category_id: null, rank: 0 },
      {
        id: "a",
        name: "A",
        handle: "a",
        parent_category_id: "top",
        rank: 0,
        metadata: { menu_group: { en: "Indoor", bn: "ইনডোর" } },
      },
      {
        id: "b",
        name: "B",
        handle: "b",
        parent_category_id: "top",
        rank: 1,
        metadata: { menu_group: { en: "Outdoor", bn: "আউটডোর" } },
      },
    ];
    const menus = buildMegaMenus({
      categories: grouped,
      tree: buildCategoryTree(grouped, "bn"),
      products: [],
      brands: [],
      filterPages: [],
      menuPromos: [],
      helpLinks: [],
      locale: "bn",
      labels,
    });
    expect(menus["top"]!.columns.map((c) => c.heading)).toEqual(["ইনডোর", "আউটডোর"]);
  });

  it("omits Top Brands, Browse and Help columns cleanly when catalogue data fails / is empty", () => {
    const menus = buildMegaMenus({
      categories: cats,
      tree: buildCategoryTree(cats, "en"),
      products: [],
      brands: [],
      filterPages: [],
      menuPromos: [],
      helpLinks: [],
      locale: "en",
      labels,
    });
    expect(menus["cam"]!.columns).toHaveLength(1);
    expect(menus["cam"]!.columns[0]!.heading).toBe("Categories");
    expect(menus["cam"]!.columns[0]!.links.every((l) => l.count === undefined)).toBe(true);
  });

  it("links a renamed category's brand landing at the new path (issue 1050)", () => {
    const renamed: CategoryRecord[] = [
      {
        id: "cam",
        name: "Security Cameras",
        handle: "security-cameras",
        parent_category_id: null,
        rank: 0,
      },
      { id: "ip", name: "IP Camera", handle: "ip-camera", parent_category_id: "cam", rank: 0 },
    ];
    const menus = buildMegaMenus({
      categories: renamed,
      tree: buildCategoryTree(renamed, "en"),
      products: [{ categories: [{ id: "ip" }], brand: { handle: "beta" } }],
      brands: [{ handle: "beta", name: "Beta" }],
      filterPages: [
        { category: "cameras", brand: "beta", intro: { en: "Beta cameras", bn: "বিটা" } },
      ],
      redirects: [
        { from_path: "/cameras", to_path: "/security-cameras" },
        { from_path: "/cameras/beta", to_path: "/security-cameras/beta" },
      ],
      menuPromos: [],
      helpLinks: [],
      locale: "en",
      labels,
    });
    expect(menus["cam"]!.columns.find((c) => c.heading === "Top brands")?.links).toEqual([
      { label: "Beta", href: "/security-cameras/beta", count: 1 },
    ]);
  });
});

describe("panelMenu (issue 1455)", () => {
  const tree = buildCategoryTree(cats, "bn");
  const cam = tree.find((c) => c.id === "cam")!;

  it("is the built menu when there is one", () => {
    const built = {
      columns: [],
      promo: null,
      summary: "built",
      totalProducts: 3,
      brandCount: 1,
    };
    expect(panelMenu(cam, { cam: built }, "bn", labels)).toBe(built);
  });

  it("falls back to one column of the sub-categories, localized", () => {
    const menu = panelMenu(cam, undefined, "bn", labels);
    expect(menu.columns).toEqual([
      {
        id: "cam-cats",
        heading: "Categories",
        links: [
          { label: "IP Camera", href: "/bn/cameras/ip-camera" },
          { label: "Wi-Fi Camera", href: "/bn/cameras/wifi-camera" },
        ],
      },
    ]);
    expect(menu.summary).toBe("2 subcategories");
    expect(menu.promo).toBeNull();
  });
});

describe("splitPanelColumns (issue 1455)", () => {
  const count = (n: number) => ({ shown: String(n), spoken: `${n} products` });
  const col = (id: string, n?: number) => ({
    id,
    heading: id,
    links: [{ label: id, href: `/${id}`, ...(n === undefined ? {} : { count: n }) }],
  });

  it("keeps the brand column apart from the lazy ones before and after it", () => {
    const split = splitPanelColumns(
      [col("cam-cats", 3), col("cam-brands", 2), col("cam-browse"), col("cam-help")],
      count,
    );
    expect(split.before.map((c) => c.id)).toEqual(["cam-cats"]);
    expect(split.brands).toEqual({
      id: "cam-brands",
      heading: "cam-brands",
      links: [
        { label: "cam-brands", href: "/cam-brands", count: { shown: "2", spoken: "2 products" } },
      ],
    });
    expect(split.after.map((c) => c.id)).toEqual(["cam-browse", "cam-help"]);
    expect(split.before[0]!.links[0]!.count).toEqual({ shown: "3", spoken: "3 products" });
  });

  it("puts every column before when a panel has no brand column", () => {
    const split = splitPanelColumns([col("cam-cats"), col("cam-help")], count);
    expect(split).toEqual({
      before: [
        { id: "cam-cats", heading: "cam-cats", links: [{ label: "cam-cats", href: "/cam-cats" }] },
        { id: "cam-help", heading: "cam-help", links: [{ label: "cam-help", href: "/cam-help" }] },
      ],
      brands: null,
      after: [],
    });
  });
});

describe("buildMegaMenus with sold-out products hidden (issue 817)", () => {
  type P = MegaMenuProduct & { stock_state: string };
  const catalogue: P[] = [
    { categories: [{ id: "ip" }], brand: { handle: "beta" }, stock_state: "in" },
    { categories: [{ id: "ip" }], brand: { handle: "alpha" }, stock_state: "out" },
    // Wi-Fi has only a sold-out camera: its listing is empty under `hide`.
    { categories: [{ id: "wifi" }], brand: { handle: "gamma" }, stock_state: "out" },
  ];
  const build = (mode: "last" | "hide") =>
    buildMegaMenus({
      categories: cats,
      tree: buildCategoryTree(cats, "en"),
      products: listedProducts(catalogue, mode),
      brands,
      filterPages: [],
      menuPromos: [],
      helpLinks: [],
      locale: "en",
      labels,
      hideEmpty: mode === "hide",
    });
  const links = (menu: ReturnType<typeof build>[string] | undefined) =>
    (menu?.columns ?? []).flatMap((c) => c.links.map((l) => ({ label: l.label, count: l.count })));

  it("last: every product counts and every sub-category is linked", () => {
    const all = links(build("last")["cam"]);
    expect(all).toContainEqual({ label: "IP Camera", count: 2 });
    expect(all).toContainEqual({ label: "Wi-Fi Camera", count: 1 });
    expect(all).toContainEqual({ label: "Gamma", count: 1 });
  });

  it("hide: counts are the listings'; empty sub-categories and brands are not linked", () => {
    const shown = links(build("hide")["cam"]);
    expect(shown).toContainEqual({ label: "IP Camera", count: 1 });
    expect(shown.map((l) => l.label)).not.toContain("Wi-Fi Camera");
    expect(shown.map((l) => l.label)).not.toContain("Gamma");
    expect(shown.map((l) => l.label)).not.toContain("Alpha");
    expect(shown).toContainEqual({ label: "Beta", count: 1 });
  });

  it("hide: a category with nothing listed has no panel", () => {
    const menus = buildMegaMenus({
      categories: cats,
      tree: buildCategoryTree(cats, "en"),
      products: listedProducts(
        catalogue.filter((p) => p.stock_state === "out"),
        "hide",
      ),
      brands,
      filterPages: [],
      menuPromos: [],
      helpLinks: [],
      locale: "en",
      labels,
      hideEmpty: true,
    });
    expect(menus["cam"]).toBeUndefined();
  });
});
