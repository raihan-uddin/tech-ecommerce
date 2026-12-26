import { NextRequest, NextResponse } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Issue 1645: /en/… answers one permanent redirect. next-intl's middleware does not load under
// plain Node ESM, so it is replaced by what it does here: 307 to the path without the default
// prefix, query kept. The real one runs in e2e/tests/redirects.spec.ts.
vi.mock("next-intl/middleware", () => ({
  default: () => (request: NextRequest) => {
    const { pathname } = request.nextUrl;
    if (!/^\/en(?:\/|$)/.test(pathname)) return NextResponse.next();
    const url = request.nextUrl.clone();
    url.pathname = pathname.slice("/en".length) || "/";
    return NextResponse.redirect(url);
  },
}));
const rules = vi.fn(() => new Map<string, string>());
const gone = vi.fn(() => new Set<string>());
vi.mock("../src/lib/redirects.ts", async (original) => ({
  ...(await original<typeof import("../src/lib/redirects.ts")>()),
  getRedirectRules: async () => rules(),
  getGonePaths: async () => gone(),
}));
vi.mock("../src/lib/bangla-site-proxy.ts", async (original) => ({
  ...(await original<typeof import("../src/lib/bangla-site-proxy.ts")>()),
  banglaSiteLive: async () => true,
}));
vi.mock("../src/lib/top-categories.ts", () => ({
  getTopCategoryHandles: async () => new Set(["cctv-camera"]),
  categoryHandles: () => null,
}));
vi.mock("../src/lib/product-exists.ts", () => ({ productExists: async () => null }));

const { default: proxy } = await import("../src/proxy.ts");

const get = async (path: string, method = "GET") => {
  const res = await proxy(new NextRequest(`https://shop.example.test${path}`, { method }));
  const location = res.headers.get("location");
  return [res.status, location && location.replace("https://shop.example.test", "")];
};

describe("/en/… (issue 1645)", () => {
  beforeEach(() => {
    rules.mockReturnValue(new Map());
    gone.mockReturnValue(new Set());
  });

  it("answers 308 to the page without the prefix, query kept", async () => {
    expect(await get("/en")).toEqual([308, "/"]);
    expect(await get("/en/cctv-camera")).toEqual([308, "/cctv-camera"]);
    expect(await get("/en/cctv-camera?page=2&utm_source=a")).toEqual([
      308,
      "/cctv-camera?page=2&utm_source=a",
    ]);
    expect(await get("/en/cart", "POST")).toEqual([308, "/cart"]);
  });

  it("goes to the end of a redirect rule in one hop, and a gone page is gone at once", async () => {
    rules.mockReturnValue(new Map([["/old", "/cctv-camera"]]));
    gone.mockReturnValue(new Set(["/ended"]));
    expect(await get("/en/old?a=1")).toEqual([301, "/cctv-camera?a=1"]);
    expect(await get("/en/ended")).toEqual([410, null]);
  });

  it("leaves pages without the prefix and /bn alone", async () => {
    for (const path of ["/", "/cctv-camera", "/bn", "/bn/cctv-camera", "/english"])
      expect([path, ...(await get(path))]).toEqual([path, 200, null]);
  });
});
