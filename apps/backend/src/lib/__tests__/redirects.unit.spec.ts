import {
  canRedirectFrom,
  categoryPublicPaths,
  categoryRedirectMoves,
  hasLocalePrefix,
  normalizeRedirectPath,
  planRedirectSync,
  redirectLoops,
} from "../redirects";

describe("normalizeRedirectPath", () => {
  it("keeps a site path, trimmed and without a trailing slash", () => {
    expect(normalizeRedirectPath(" /old-page/ ")).toBe("/old-page");
    expect(normalizeRedirectPath("/Old/Path//")).toBe("/Old/Path");
    expect(normalizeRedirectPath("/")).toBe("/");
    expect(normalizeRedirectPath("/ক্যামেরা")).toBe("/ক্যামেরা");
  });

  it("stores a percent-encoded path decoded, so it is matched and never encoded twice", () => {
    expect(normalizeRedirectPath(encodeURI("/ক্যামেরা/পুরোনো"))).toBe("/ক্যামেরা/পুরোনো");
    expect(normalizeRedirectPath("/old%2Dpage")).toBe("/old-page");
    // A broken escape, or an escape that hides a space, is refused.
    expect(normalizeRedirectPath("/%E0%A4%A")).toBeNull();
    expect(normalizeRedirectPath("/a%20b")).toBeNull();
  });

  it("refuses anything that is not a path on this site", () => {
    const bad = [
      "",
      "old",
      "https://example.test/x",
      "//example.test",
      "/\\example.test",
      "/a//b",
      "/a?b=1",
      "/a#b",
      "/a b",
      "/a\nb",
      `/${"x".repeat(500)}`,
      5,
      null,
    ];
    for (const v of bad) expect(normalizeRedirectPath(v)).toBeNull();
  });
});

describe("hasLocalePrefix", () => {
  const locales = ["en", "bn"];
  it("finds every locale of the shop, the default one included", () => {
    for (const p of ["/bn", "/bn/x", "/en", "/en/old-page"]) {
      expect(hasLocalePrefix(p, locales)).toBe(true);
    }
  });
  it("only a whole first segment counts", () => {
    for (const p of ["/", "/english", "/bnx/y", "/x/bn", "/x/en"]) {
      expect(hasLocalePrefix(p, locales)).toBe(false);
    }
    expect(hasLocalePrefix("/bn/x", ["en"])).toBe(false);
  });
});

describe("canRedirectFrom", () => {
  it("not the home page or the storefront's own paths", () => {
    for (const p of ["/", "/api/revalidate", "/_next/static/x", "/sitemaps/pages.xml"]) {
      expect(canRedirectFrom(p)).toBe(false);
    }
    expect(canRedirectFrom("/apiary")).toBe(true);
    expect(canRedirectFrom("/old-page")).toBe(true);
  });
});

describe("redirectLoops", () => {
  const rules = [
    { from_path: "/a", to_path: "/b" },
    { from_path: "/b", to_path: "/c" },
  ];
  it("finds a loop of any length through the new rule", () => {
    expect(redirectLoops(rules, "/c", "/a")).toBe(true);
    expect(redirectLoops(rules, "/c", "/b")).toBe(true);
    expect(redirectLoops([], "/a", "/a")).toBe(true);
  });
  it("a chain is not a loop", () => {
    expect(redirectLoops(rules, "/c", "/d")).toBe(false);
    expect(redirectLoops(rules, "/z", "/a")).toBe(false);
    expect(redirectLoops([], "/a", "/b")).toBe(false);
  });
});

describe("categoryPublicPaths and categoryRedirectMoves (issue 852)", () => {
  it("computes category, child category, and curated brand landing page moves when a parent handle changes", () => {
    const pub = { is_active: true, is_internal: false };
    const before = [
      { id: "c_top", handle: "cctv-camera", parent_category_id: null, ...pub },
      { id: "c_sub", handle: "ip-camera", parent_category_id: "c_top", ...pub },
      { id: "c_other", handle: "nvr", parent_category_id: null, ...pub },
    ];
    const after = [
      { id: "c_top", handle: "security-cameras", parent_category_id: null, ...pub },
      { id: "c_sub", handle: "ip-camera", parent_category_id: "c_top", ...pub },
      { id: "c_other", handle: "nvr", parent_category_id: null, ...pub },
    ];
    const filterPages = [
      { category: "cctv-camera", brand: "dahua" },
      { category: "ip-camera", brand: "hikvision" },
      { category: "nvr", brand: "hikvision" },
    ];
    expect(categoryPublicPaths(before)).toEqual(
      new Map([
        ["c_top", "/cctv-camera"],
        ["c_sub", "/cctv-camera/ip-camera"],
        ["c_other", "/nvr"],
      ]),
    );
    const { moves, livePaths } = categoryRedirectMoves(before, after, filterPages);
    expect(moves).toEqual([
      { from_path: "/cctv-camera", to_path: "/security-cameras" },
      { from_path: "/cctv-camera/dahua", to_path: "/security-cameras/dahua" },
      { from_path: "/cctv-camera/ip-camera", to_path: "/security-cameras/ip-camera" },
      {
        from_path: "/cctv-camera/ip-camera/hikvision",
        to_path: "/security-cameras/ip-camera/hikvision",
      },
    ]);
    expect(livePaths).toEqual([
      "/security-cameras",
      "/security-cameras/dahua",
      "/security-cameras/ip-camera",
      "/security-cameras/ip-camera/hikvision",
    ]);
  });

  it("carries forward existing redirected brand sub-paths on a second category rename", () => {
    const before = [{ id: "c_top", handle: "security-cameras", parent_category_id: null }];
    const after = [{ id: "c_top", handle: "cameras", parent_category_id: null }];
    const existing = [
      { from_path: "/cctv-camera", to_path: "/security-cameras" },
      { from_path: "/cctv-camera/dahua", to_path: "/security-cameras/dahua" },
    ];
    const { moves } = categoryRedirectMoves(before, after, [], existing);
    expect(moves).toEqual([
      { from_path: "/security-cameras", to_path: "/cameras" },
      { from_path: "/security-cameras/dahua", to_path: "/cameras/dahua" },
    ]);
  });

  it("an inactive category still moves, and does not free the new path (issue 1042)", () => {
    const before = [{ id: "c", handle: "old-cat", parent_category_id: null, is_active: false }];
    const after = [{ id: "c", handle: "new-cat", parent_category_id: null, is_active: false }];
    const { moves, livePaths } = categoryRedirectMoves(before, after, [
      { category: "old-cat", brand: "dahua" },
    ]);
    expect(moves).toEqual([
      { from_path: "/old-cat", to_path: "/new-cat" },
      { from_path: "/old-cat/dahua", to_path: "/new-cat/dahua" },
    ]);
    expect(livePaths).toEqual([]);
  });

  it("activating a category frees its path and its brand landing paths (issue 1042)", () => {
    const before = [
      { id: "c", handle: "cams", parent_category_id: null, is_active: false, is_internal: false },
    ];
    const after = [
      { id: "c", handle: "cams", parent_category_id: null, is_active: true, is_internal: false },
    ];
    const { moves, livePaths } = categoryRedirectMoves(before, after, [
      { category: "cams", brand: "dahua" },
      { category: "other", brand: "hikvision" },
    ]);
    expect(moves).toEqual([]);
    expect(livePaths).toEqual(["/cams", "/cams/dahua"]);
  });

  it("a hidden category, and a child of one, is not a live path (issue 1042)", () => {
    const before = [
      { id: "p", handle: "parent", parent_category_id: null, is_active: true, is_internal: true },
      { id: "c", handle: "child", parent_category_id: "p", is_active: false, is_internal: false },
    ];
    const after = [
      { id: "p", handle: "parent", parent_category_id: null, is_active: true, is_internal: true },
      { id: "c", handle: "child", parent_category_id: "p", is_active: true, is_internal: false },
    ];
    expect(categoryRedirectMoves(before, after, []).livePaths).toEqual([]);
  });
});

describe("planRedirectSync (issue 852)", () => {
  it("collapses A → B then B → C into one hop (A → C and B → C)", () => {
    const existing = [{ id: "r1", from_path: "/a", to_path: "/b1" }];
    const plan = planRedirectSync(existing, [{ from_path: "/b1", to_path: "/c" }]);
    expect(plan).toEqual({
      toDelete: [],
      toUpdate: [{ before: existing[0], to_path: "/c" }],
      toCreate: [{ from_path: "/b1", to_path: "/c" }],
    });
  });

  it("breaks a cycle when B reverts back to A: deletes A → B and creates B → A", () => {
    const existing = [{ id: "r1", from_path: "/a", to_path: "/b1" }];
    const plan = planRedirectSync(existing, [{ from_path: "/b1", to_path: "/a" }]);
    expect(plan).toEqual({
      toDelete: [existing[0]],
      toUpdate: [],
      toCreate: [{ from_path: "/b1", to_path: "/a" }],
    });
  });

  it("does not delete a redirect just because a move lands on its path (issue 1042)", () => {
    const existing = [{ id: "r1", from_path: "/old", to_path: "/kept" }];
    // A draft moving onto /old must keep the redirect that starts there, and collapse to one hop.
    const kept = planRedirectSync(existing, [{ from_path: "/draft", to_path: "/old" }]);
    expect(kept).toEqual({
      toDelete: [],
      toUpdate: [],
      toCreate: [{ from_path: "/draft", to_path: "/kept" }],
    });
    // A published page on /old removes that redirect and points the move at the live page.
    const live = planRedirectSync(existing, [{ from_path: "/draft", to_path: "/old" }], ["/old"]);
    expect(live).toEqual({
      toDelete: [existing[0]],
      toUpdate: [],
      toCreate: [{ from_path: "/draft", to_path: "/old" }],
    });
  });

  it("removes a redirect when a new entity reuses its old path", () => {
    const existing = [{ id: "r1", from_path: "/a", to_path: "/b" }];
    const plan = planRedirectSync(existing, [], ["/a"]);
    expect(plan).toEqual({
      toDelete: [existing[0]],
      toUpdate: [],
      toCreate: [],
    });
  });

  it("never creates X → X or redirects reserved paths", () => {
    const plan = planRedirectSync(
      [],
      [
        { from_path: "/same", to_path: "/same" },
        { from_path: "/", to_path: "/home" },
        { from_path: "/api/test", to_path: "/x" },
      ],
    );
    expect(plan).toEqual({ toDelete: [], toUpdate: [], toCreate: [] });
  });
});

describe("the shop's own pages (issue 391)", () => {
  const on = { is_active: true, is_internal: false, parent_category_id: null };
  it("are never sent away when a category or product that had their address is renamed", () => {
    const brand = { ...on, id: "1", handle: "brand" };
    const child = { ...on, id: "2", handle: "acme", parent_category_id: "1" };
    const { moves } = categoryRedirectMoves(
      [brand, child],
      [{ ...brand, handle: "makers" }, child],
      [{ category: "makers", brand: "bolt" }],
    );
    expect(moves).toEqual([]);
    const plan = planRedirectSync([], [{ from_path: "/cart", to_path: "/cart-2" }]);
    expect(plan.toCreate).toEqual([]);
    // A brand's own rename is below /brand, and staff can still make a rule by hand.
    const renamed = [{ from_path: "/brand/acme", to_path: "/brand/acme-2" }];
    expect(planRedirectSync([], renamed).toCreate).toEqual(renamed);
    expect(canRedirectFrom("/offers")).toBe(true);
  });
});
