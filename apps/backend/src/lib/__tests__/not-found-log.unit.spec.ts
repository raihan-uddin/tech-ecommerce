import {
  handleSimilarity,
  normalizeHitPath,
  referrerHost,
  suggestTarget,
  type SuggestionCandidate,
} from "../not-found-log";

const locales = ["en", "bn"];

describe("normalizeHitPath", () => {
  it("keeps page paths, lower-cased, without a language prefix or trailing slash", () => {
    expect(normalizeHitPath("/Old-Cameras/", locales)).toBe("/old-cameras");
    expect(normalizeHitPath("/bn/old-cameras", locales)).toBe("/old-cameras");
    expect(normalizeHitPath("/BN/Old-Cameras", locales)).toBe("/old-cameras");
    expect(normalizeHitPath("/en/old-cameras", locales)).toBe("/old-cameras");
    expect(normalizeHitPath("/cctv-camera/ip-camra", locales)).toBe("/cctv-camera/ip-camra");
    expect(normalizeHitPath(encodeURI("/পুরোনো"), locales)).toBe("/পুরোনো");
  });

  it("drops what is not worth a row: queries, files, machinery, the home page, long paths", () => {
    for (const bad of [
      "/x?id=5",
      "/x#top",
      "https://evil.example.test/x",
      "//evil.example.test",
      "/",
      "/bn",
      "/wp-login.php",
      "/images/a.png",
      "/api/revalidate",
      "/_next/static/x",
      "/sitemaps/products.xml",
      "/robots.txt",
      "/%E0%A4%A",
      `/${"a".repeat(250)}`,
      5,
      null,
    ]) {
      expect({ bad, out: normalizeHitPath(bad, locales) }).toEqual({ bad, out: null });
    }
  });
});

describe("referrerHost", () => {
  it("keeps the host only, never a path or a query", () => {
    expect(referrerHost("https://www.Google.com/search?q=secret+name")).toBe("www.google.com");
    expect(referrerHost("http://l.facebook.com/l.php?u=x")).toBe("l.facebook.com");
  });

  it("returns null for anything else", () => {
    for (const bad of ["", "   ", "not a url", "ftp://x.test/", "javascript:alert(1)", null, 5]) {
      expect(referrerHost(bad)).toBeNull();
    }
    expect(referrerHost(`https://${"a".repeat(200)}.test/`)).toBeNull();
  });
});

describe("handleSimilarity and suggestTarget", () => {
  const candidates: SuggestionCandidate[] = [
    { path: "/cctv-camera", handle: "cctv-camera", kind: "category" },
    { path: "/cctv-camera/ip-camera", handle: "ip-camera", kind: "category" },
    { path: "/recorder/nvr", handle: "nvr", kind: "category" },
    { path: "/hikvision-ds-2cd2143g2-i", handle: "hikvision-ds-2cd2143g2-i", kind: "product" },
    { path: "/uniview-ipc2101-3mp", handle: "uniview-ipc2101-3mp", kind: "product" },
    { path: "/dahua-ipc-hfw2431s-s-s2", handle: "dahua-ipc-hfw2431s-s-s2", kind: "product" },
  ];

  it("scores a misspelt handle high and an unrelated one low", () => {
    expect(handleSimilarity("ip-camera", "ip-camera")).toBe(1);
    expect(handleSimilarity("ip-camra", "ip-camera")).toBeGreaterThan(0.7);
    expect(handleSimilarity("hikvision-ds-2cd2143g2", "hikvision-ds-2cd2143g2-i")).toBeGreaterThan(
      0.9,
    );
    expect(handleSimilarity("wifi-router", "ip-camera")).toBeLessThan(0.4);
    expect(handleSimilarity("", "ip-camera")).toBe(0);
  });

  it("suggests the closest category or product by the last segment of the path", () => {
    expect(suggestTarget("/old/ip-camra", candidates)).toEqual({
      path: "/cctv-camera/ip-camera",
      kind: "category",
      score: expect.any(Number),
    });
    expect(suggestTarget("/hikvision-ds-2cd2143g2", candidates)?.path).toBe(
      "/hikvision-ds-2cd2143g2-i",
    );
    expect(suggestTarget("/uniview-ipc-2101-3mp", candidates)?.path).toBe("/uniview-ipc2101-3mp");
  });

  it("suggests nothing for an unrelated path, an empty one, or the path itself", () => {
    expect(suggestTarget("/wifi-router-deals", candidates)).toBeNull();
    expect(suggestTarget("/", candidates)).toBeNull();
    expect(suggestTarget("/cctv-camera", [candidates[0]!])).toBeNull();
    expect(suggestTarget("/ip-camra", [])).toBeNull();
  });

  it("a category wins a tie", () => {
    const tie: SuggestionCandidate[] = [
      { path: "/same-name", handle: "same-name", kind: "product" },
      { path: "/cat/same-name", handle: "same-name", kind: "category" },
    ];
    expect(suggestTarget("/same-nam", tie)?.kind).toBe("category");
  });
});
