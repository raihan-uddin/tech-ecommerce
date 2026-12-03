import {
  canRedirectFrom,
  hasLocalePrefix,
  normalizeRedirectPath,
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
