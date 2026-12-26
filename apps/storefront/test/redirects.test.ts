import { afterEach, describe, expect, it, vi } from "vitest";
import {
  isGone,
  MAX_REDIRECT_HOPS,
  redirectLocation,
  redirectTarget,
  toGonePaths,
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
    // English has no prefix on this site: straight to the rule's target, not to /old-cameras first.
    expect(locate("/en/old-cameras")).toBe("/cctv-camera");
    expect(locate("/en/gone")).toBe("/");
    expect(locate("/en/cctv-camera")).toBeNull(); // no rule: the proxy drops the prefix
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
    // A shared package code is case-sensitive base64url (issue 600): never folded.
    expect(locate("/b/qeIxB2CHvU53QIAcRaZP9Q")).toBeNull();
    expect(locate("/bn/b/qeIxB2CHvU53QIAcRaZP9Q")).toBeNull();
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

describe("gone (410) rules (issue 517)", () => {
  const feed = {
    redirects: [
      { from_path: "/old-cameras", to_path: "/cctv-camera", type: "301" },
      { from_path: "/discontinued-cam", to_path: null, type: "410" },
      { from_path: "/পুরোনো-ক্যামেরা", to_path: null, type: "410" },
      { from_path: "/", to_path: null, type: "410" },
      { from_path: "https://evil.example.test", to_path: null, type: "410" },
      { from_path: "/x", to_path: null, type: "301" },
      null,
    ],
  };
  const gone = toGonePaths(feed);
  const check = (path: string) => isGone(gone, path, ["en", "bn"], "en");

  it("keeps the 410 rows that are site paths, never the home page, and ignores 301 rows", () => {
    expect([...gone].sort()).toEqual(["/discontinued-cam", "/পুরোনো-ক্যামেরা"].sort());
    for (const bad of [null, {}, { redirects: "x" }]) expect(toGonePaths(bad).size).toBe(0);
  });

  it("a 410 row is not a 301 rule (a feed row without a target is dropped there)", () => {
    expect(toRedirectRules(feed).get("/discontinued-cam")).toBeUndefined();
    expect(toRedirectRules(feed).get("/old-cameras")).toBe("/cctv-camera");
  });

  it("matches the path under every locale prefix, ignoring a trailing slash and letter case", () => {
    expect(check("/discontinued-cam")).toBe(true);
    expect(check("/discontinued-cam/")).toBe(true);
    expect(check("/Discontinued-Cam")).toBe(true);
    expect(check("/bn/discontinued-cam")).toBe(true);
    expect(check("/en/discontinued-cam")).toBe(true);
    expect(check(encodeURI("/পুরোনো-ক্যামেরা"))).toBe(true);
    expect(check(encodeURI("/bn/পুরোনো-ক্যামেরা"))).toBe(true);
  });

  it("does not match other paths, a longer path, the home page or a broken escape", () => {
    expect(check("/discontinued-cam-2")).toBe(false);
    expect(check("/shop/discontinued-cam")).toBe(false);
    expect(check("/old-cameras")).toBe(false);
    expect(check("/")).toBe(false);
    expect(check("/bn")).toBe(false);
    expect(check("/%E0%A4%A")).toBe(false);
    expect(isGone(new Set(), "/discontinued-cam", ["en", "bn"], "en")).toBe(false);
  });
});

describe("getRedirectRules on a slow backend (issue 1306)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it("the first request waits a moment, then goes on without rules; the list follows", async () => {
    const { getRedirectRules } = await import("../src/lib/redirects.ts");
    let answer!: (r: Response) => void;
    const slow = vi.fn(() => new Promise<Response>((resolve) => (answer = resolve)));
    vi.stubGlobal("fetch", slow);
    const started = performance.now();
    expect((await getRedirectRules()).size).toBe(0);
    expect(performance.now() - started).toBeLessThan(1000);
    expect((await getRedirectRules()).size).toBe(0);
    expect(slow).toHaveBeenCalledTimes(1);
    answer(Response.json({ redirects: [{ from_path: "/old", to_path: "/new" }] }));
    await vi.waitFor(async () => expect((await getRedirectRules()).get("/old")).toBe("/new"));
  });
});
