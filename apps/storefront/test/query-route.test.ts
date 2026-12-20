import { readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { pathToRegexp } from "next/dist/compiled/path-to-regexp";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  catalogueRoutePath,
  cmsEdgeCacheRules,
  edgeCacheRules,
  hasPageQuery,
  isCleanQuery,
  isInternalPath,
  OWN_ROUTES,
  PRODUCT_SEGMENT,
  QUERY_SEGMENT,
} from "../src/lib/query-route.ts";
import {
  forgetTopCategories,
  getTopCategoryHandles,
  topCategoryHandles,
} from "../src/lib/top-categories.ts";

const locales = ["en", "bn"];
const top = new Set(["cctv-camera", "network"]);
const products = new Set(["hikvision-ipc2102-4mp", "network"]);
const route = (path: string, query = "", known: ReadonlySet<string> | null = products) =>
  catalogueRoutePath(path, new URLSearchParams(query), locales, "en", top, known);

describe("catalogueRoutePath (issue 1274)", () => {
  it("serves a product's clean URL from the cached twin, in its locale", () => {
    expect(route("/hikvision-ipc2102-4mp")).toBe(`/en/${PRODUCT_SEGMENT}/hikvision-ipc2102-4mp`);
    expect(route("/bn/hikvision-ipc2102-4mp")).toBe(`/bn/${PRODUCT_SEGMENT}/hikvision-ipc2102-4mp`);
    // Ad tags and the router's own `_rsc` do not change the page.
    expect(route("/hikvision-ipc2102-4mp", "utm_source=fb&fbclid=x&gclid=1&_rsc=1a")).toBe(
      `/en/${PRODUCT_SEGMENT}/hikvision-ipc2102-4mp`,
    );
  });

  it("leaves listings, queries and the shop's other routes on their own routes", () => {
    for (const path of [
      "/",
      "/bn",
      "/cctv-camera",
      "/bn/network",
      "/cctv-camera/ip-camera",
      "/cctv-camera/ip-camera/dahua",
      "/brand/dahua",
      "/price-list/cctv-camera",
      "/stores",
      "/search",
      "/compare",
      "/account/login",
      "/checkout",
      "/opengraph-image",
    ]) {
      expect(route(path), path).toBeNull();
    }
    // A product with a query the page may read is rendered per request on the catch-all.
    expect(route("/hikvision-ipc2102-4mp", "page=2")).toBeNull();
  });

  it("sends only known products to the cached twin: any other path is an uncached 404 (issue 1482)", () => {
    for (const path of [
      "/wp-login.php",
      "/wp-admin",
      "/no-such-page-perfcheck",
      "/bn/no-such-page",
      "/Admin",
      "/x_y",
      "/%E0%A6%95",
    ]) {
      expect(route(path), path).toBeNull();
    }
    // Before the catalogue list has loaded, nothing goes to the twin (rendered per request).
    expect(route("/hikvision-ipc2102-4mp", "", null)).toBeNull();
    // A category wins over a product with the same handle.
    expect(route("/network")).toBeNull();
  });

  it("sends All Brands with a search to its per-request twin", () => {
    expect(route("/brands")).toBeNull();
    expect(route("/brands", "utm_source=x")).toBeNull();
    expect(route("/brands", "q=hik")).toBe(`/en/${QUERY_SEGMENT}/brands`);
    expect(route("/bn/brands", "q=hik")).toBe(`/bn/${QUERY_SEGMENT}/brands`);
  });

  it("lists every route folder next to the catch-all", () => {
    const folders = (dir: string) =>
      readdirSync(fileURLToPath(new URL(dir, import.meta.url)), { withFileTypes: true })
        .map((e) => (e.isDirectory() ? e.name : e.name.replace(/\.tsx?$/, "")))
        .filter(
          (n) => !["[...rest]", "%5Fp", "%5Fq", "layout", "page", "error", "not-found"].includes(n),
        );
    const found = [
      ...folders("../src/app/[locale]/"),
      ...folders("../src/app/(checkout)/[locale]/"),
    ].sort();
    expect(found).toEqual([...OWN_ROUTES].sort());
  });
});

describe("hasPageQuery, isCleanQuery, isInternalPath, topCategoryHandles", () => {
  it("tells a page query from tags", () => {
    expect(hasPageQuery(new URLSearchParams("UTM_Source=x"))).toBe(false);
    expect(hasPageQuery(new URLSearchParams("in_stock=1"))).toBe(true);
  });

  it("is clean without values other than tags", () => {
    expect(isCleanQuery({})).toBe(true);
    expect(isCleanQuery({ sort: undefined, utm_source: "fb" })).toBe(true);
    expect(isCleanQuery({ sort: "price_asc" })).toBe(false);
  });

  it("spots a direct request for the internal twins", () => {
    expect(isInternalPath(`/${PRODUCT_SEGMENT}/x`, locales)).toBe(true);
    expect(isInternalPath(`/bn/${QUERY_SEGMENT}/brands`, locales)).toBe(true);
    expect(isInternalPath(`/en/${QUERY_SEGMENT}`, locales)).toBe(true);
    expect(isInternalPath("/%5Fp/x", locales)).toBe(true);
    expect(isInternalPath("/bn/%5fp/x", locales)).toBe(true);
    expect(isInternalPath("/%E0%A4%A", locales)).toBe(false);
    expect(isInternalPath("/cctv-camera", locales)).toBe(false);
  });

  it("keeps only the top-level handles of a category list", () => {
    const feed = {
      product_categories: [
        { handle: "cctv-camera", parent_category_id: null },
        { handle: "ip-camera", parent_category_id: "pcat_1" },
        { handle: "network" },
        { id: "no-handle" },
      ],
    };
    expect([...topCategoryHandles(feed)]).toEqual(["cctv-camera", "network"]);
    expect(topCategoryHandles(null).size).toBe(0);
  });
});

describe("getTopCategoryHandles", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("keeps the list a minute, and reloads it at once after forgetTopCategories", async () => {
    const answer = (handles: string[]) =>
      vi.fn(async () =>
        Response.json({ product_categories: handles.map((handle) => ({ handle })) }),
      );
    const first = answer(["cctv-camera"]);
    vi.stubGlobal("fetch", first);
    forgetTopCategories();
    expect([...(await getTopCategoryHandles())]).toEqual(["cctv-camera"]);
    const second = answer(["cctv-camera", "solar"]);
    vi.stubGlobal("fetch", second);
    expect([...(await getTopCategoryHandles())]).toEqual(["cctv-camera"]);
    expect(second).not.toHaveBeenCalled();
    forgetTopCategories();
    expect([...(await getTopCategoryHandles())]).toEqual(["cctv-camera", "solar"]);
  });

  it("never holds a request on a slow backend: the old list answers, the new one follows (issue 1306)", async () => {
    let answer!: (r: Response) => void;
    const slow = vi.fn(() => new Promise<Response>((resolve) => (answer = resolve)));
    vi.stubGlobal("fetch", slow);
    forgetTopCategories();
    const started = performance.now();
    // The list from the test above, without waiting for the backend's answer.
    expect([...(await getTopCategoryHandles())]).toEqual(["cctv-camera", "solar"]);
    expect(performance.now() - started).toBeLessThan(1000);
    // Requests meanwhile share the one load and do not wait at all.
    await getTopCategoryHandles();
    expect(slow).toHaveBeenCalledTimes(1);
    answer(Response.json({ product_categories: [{ handle: "network" }] }));
    await vi.waitFor(async () => expect([...(await getTopCategoryHandles())]).toEqual(["network"]));
  });
});

describe("edgeCacheRules (next.config.ts headers)", () => {
  const rules = edgeCacheRules(["en", "bn"], "en");
  const matches = (path: string) => rules.some((r) => pathToRegexp(r.source).test(path));

  it("covers catalogue documents in every locale", () => {
    for (const path of [
      "/cctv-camera",
      "/bn/cctv-camera",
      "/cctv-camera/ip-camera",
      "/cctv-camera/ip-camera/dahua",
      "/hikvision-ipc2102-4mp",
      "/brand/dahua",
      "/bn/price-list/cctv-camera",
    ]) {
      expect(matches(path), path).toBe(true);
    }
  });

  it("leaves the shop's own and personal routes alone", () => {
    for (const path of [
      "/",
      "/bn",
      "/brands",
      "/stores/dhaka",
      "/search",
      "/cart",
      "/account/login",
      "/checkout",
      "/api/cart/summary",
      "/guides",
      "/bn/guides",
      "/guides/best-2mp-cameras",
      "/author/staff",
      "/bn/author/staff",
      "/sitemaps/pages.xml",
      "/brand/logo-a.svg",
      "/_p/x",
      "/one/two/three/four",
    ]) {
      expect(matches(path), path).toBe(false);
    }
  });

  it("keeps guide and author pages at the edge for 10 minutes", () => {
    const cms = cmsEdgeCacheRules(["en", "bn"], "en");
    const cmsMatches = (path: string) => cms.some((r) => pathToRegexp(r.source).test(path));
    for (const path of [
      "/guides",
      "/bn/guides",
      "/guides/page/2",
      "/bn/guides/type/review",
      "/author/staff",
      "/bn/author/staff",
    ]) {
      expect(cmsMatches(path), path).toBe(true);
      expect(matches(path), path).toBe(false);
    }
    expect(cmsMatches("/cctv-camera")).toBe(false);
    expect(cms[0]?.headers).toEqual([{ key: "Cache-Control", value: "public, s-maxage=600" }]);
  });

  it("never applies to the router's own requests", () => {
    for (const rule of rules) {
      expect(rule.missing.map((m) => m.key)).toEqual(
        expect.arrayContaining(["rsc", "next-router-prefetch", "_rsc"]),
      );
      expect(rule.headers).toEqual([{ key: "Cache-Control", value: "public, s-maxage=60" }]);
    }
  });
});
