import { canRedirectFrom, normalizeRedirectPath, redirectLoops } from "../redirects";

describe("normalizeRedirectPath", () => {
  it("keeps a site path, trimmed and without a trailing slash", () => {
    expect(normalizeRedirectPath(" /old-page/ ")).toBe("/old-page");
    expect(normalizeRedirectPath("/Old/Path//")).toBe("/Old/Path");
    expect(normalizeRedirectPath("/")).toBe("/");
    expect(normalizeRedirectPath("/ক্যামেরা")).toBe("/ক্যামেরা");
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
      "/bn",
      "/bn/x",
      `/${"x".repeat(500)}`,
      5,
      null,
    ];
    for (const v of bad) expect(normalizeRedirectPath(v)).toBeNull();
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
