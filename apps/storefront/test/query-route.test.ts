import { readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  catalogueRoutePath,
  hasPageQuery,
  isCleanQuery,
  isInternalPath,
  OWN_ROUTES,
  PRODUCT_SEGMENT,
  QUERY_SEGMENT,
} from "../src/lib/query-route.ts";
import { topCategoryHandles } from "../src/lib/top-categories.ts";

const locales = ["en", "bn"];
const top = new Set(["cctv-camera", "network"]);
const route = (path: string, query = "") =>
  catalogueRoutePath(path, new URLSearchParams(query), locales, "en", top);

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
