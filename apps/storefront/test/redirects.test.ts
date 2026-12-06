import { describe, expect, it } from "vitest";
import {
  MAX_REDIRECT_HOPS,
  redirectLocation,
  redirectTarget,
  toRedirectRules,
} from "../src/lib/redirects.ts";

// 301 redirects from the admin list (technical-seo-spec §2; issue 261): lookup rules only.

const rules = toRedirectRules({
  redirects: [
    { from_path: "/old-cameras", to_path: "/cctv-camera" },
    { from_path: "/chain-a", to_path: "/chain-b" },
    { from_path: "/chain-b", to_path: "/chain-c" },
    { from_path: "/chain-c", to_path: "/cctv-camera/ip-camera" },
    { from_path: "/loop-a", to_path: "/loop-b" },
    { from_path: "/loop-b", to_path: "/loop-a" },
    { from_path: "/gone", to_path: "/" },
    { from_path: "/পুরোনো", to_path: "/cctv-camera" },
  ],
});
const locate = (path: string) => redirectLocation(rules, path, ["en", "bn"], "en");

describe("toRedirectRules", () => {
  it("keeps site paths only: never another host, never the home page as a source", () => {
    const safe = toRedirectRules({
      redirects: [
        { from_path: "/a", to_path: "/b" },
        { from_path: "/x", to_path: "//evil.example.test" },
        { from_path: "/y", to_path: "https://evil.example.test" },
        { from_path: "/z", to_path: "/\\evil.example.test" },
        { from_path: "/", to_path: "/b" },
        { from_path: "c", to_path: "/b" },
        { from_path: "/n", to_path: 5 },
        null,
      ],
    });
    expect([...safe]).toEqual([["/a", "/b"]]);
    for (const feed of [null, {}, { redirects: "x" }]) expect(toRedirectRules(feed).size).toBe(0);
  });
});

describe("redirectTarget", () => {
  it("follows a chain to its end, so the visitor gets one hop", () => {
    expect(redirectTarget(rules, "/old-cameras")).toBe("/cctv-camera");
    expect(redirectTarget(rules, "/chain-a")).toBe("/cctv-camera/ip-camera");
    expect(redirectTarget(rules, "/chain-b")).toBe("/cctv-camera/ip-camera");
  });

  it("no rule, or a loop: no redirect", () => {
    expect(redirectTarget(rules, "/cctv-camera")).toBeNull();
    expect(redirectTarget(rules, "/loop-a")).toBeNull();
    expect(redirectTarget(rules, "/loop-b")).toBeNull();
  });

  it("stops after the hop limit instead of following a very long chain forever", () => {
    const long = new Map(Array.from({ length: 20 }, (_, i) => [`/p${i}`, `/p${i + 1}`]));
    expect(redirectTarget(long, "/p0")).toBe(`/p${MAX_REDIRECT_HOPS}`);
  });
});

describe("redirectLocation", () => {
  it("answers the same rule under /bn, ignores a trailing slash, keeps other paths", () => {
    expect(locate("/old-cameras")).toBe("/cctv-camera");
    expect(locate("/old-cameras/")).toBe("/cctv-camera");
    expect(locate("/bn/old-cameras")).toBe("/bn/cctv-camera");
    expect(locate("/bn/gone")).toBe("/bn");
    expect(locate("/gone")).toBe("/");
    expect(locate("/")).toBeNull();
    expect(locate("/bn")).toBeNull();
    expect(locate("/Old-Cameras")).toBe("/cctv-camera"); // one hop: lowercase + rule
    expect(locate("/en/old-cameras")).toBeNull(); // "en" has no prefix on this site
  });

  it("folds uppercase paths to lowercase in one hop without breaking /bn, Bangla or order IDs (issue 852)", () => {
    expect(locate("/CCTV-Camera")).toBe("/cctv-camera");
    expect(locate("/CCTV-Camera/IP-Camera")).toBe("/cctv-camera/ip-camera");
    expect(locate("/CCTV-Camera/")).toBe("/cctv-camera");
    expect(locate("/bn/CCTV-Camera")).toBe("/bn/cctv-camera");
    expect(locate("/BN/CCTV-Camera")).toBe("/bn/cctv-camera");
    expect(locate("/BN")).toBe("/bn");
    expect(locate("/BN/Old-Cameras")).toBe("/bn/cctv-camera"); // one hop with rule
    // Works even when the admin redirect list is empty.
    expect(redirectLocation(new Map(), "/CCTV-Camera", ["en", "bn"], "en")).toBe("/cctv-camera");
    // Percent-encoded Bangla URLs contain uppercase hex (%E0%A6…) but no uppercase letters.
    expect(locate(encodeURI("/ক্যামেরা"))).toBeNull();
    // Case-sensitive order IDs under /account/orders/:id are preserved.
    expect(locate("/account/orders/order_01JXYZ8K9ABC")).toBeNull();
    expect(locate("/bn/account/orders/order_01JXYZ8K9ABC")).toBeNull();
    expect(locate("/BN/account/orders/order_01JXYZ8K9ABC")).toBe(
      "/bn/account/orders/order_01JXYZ8K9ABC",
    );
    expect(locate("/checkout/payment/callback")).toBeNull();
    // Reserved %XX escapes are preserved without double-encoding (PR 1040 review).
    expect(locate("/a%2Fb")).toBeNull();
    expect(locate("/c%2B%2B")).toBeNull();
    expect(locate("/A%2Fb")).toBe("/a%2Fb");
    expect(locate("/C%2B%2B")).toBe("/c%2B%2B");
    // Protocol-relative paths are rejected by SITE_PATH even when they have uppercase letters.
    expect(locate("//3232235777/A")).toBeNull();
    expect(locate("//evil.example.test/A")).toBeNull();
    // Uppercase default-locale prefix drops /en in one hop so next-intl doesn't add a second hop.
    expect(locate("/EN/Foo")).toBe("/foo");
    expect(locate("/EN")).toBe("/");
    expect(locate("/en/Foo")).toBe("/foo");
    expect(locate("/EN/Old-Cameras")).toBe("/cctv-camera");
    expect(locate("/EN/account/orders/order_01JXYZ8K9ABC")).toBe(
      "/account/orders/order_01JXYZ8K9ABC",
    );
  });

  it("matches encoded paths and gives an encoded Location", () => {
    expect(locate(encodeURI("/পুরোনো"))).toBe("/cctv-camera");
    expect(locate("/%E0%A4%A")).toBeNull(); // malformed escape
    const bangla = toRedirectRules({ redirects: [{ from_path: "/a", to_path: "/ক্যামেরা" }] });
    expect(redirectLocation(bangla, "/a", ["en", "bn"], "en")).toBe(encodeURI("/ক্যামেরা"));
  });

  it("an empty list does not redirect lowercase paths", () => {
    expect(redirectLocation(new Map(), "/old-cameras", ["en", "bn"], "en")).toBeNull();
  });
});
