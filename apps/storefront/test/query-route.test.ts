import { readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  hasPageQuery,
  isCleanQuery,
  isQueryRoutePath,
  OWN_ROUTES,
  QUERY_SEGMENT,
  queryRoutePath,
} from "../src/lib/query-route.ts";

const locales = ["en", "bn"];
const twin = (path: string, query: string) =>
  queryRoutePath(path, new URLSearchParams(query), locales, "en");

describe("queryRoutePath (issue 1274)", () => {
  it("keeps clean URLs on the cached routes", () => {
    for (const path of [
      "/",
      "/cctv-camera",
      "/bn/cctv-camera/ip-camera",
      "/brands",
      "/brand/dahua",
    ]) {
      expect(twin(path, "")).toBeNull();
    }
  });

  it("keeps ad tags and the router's _rsc on the cached routes", () => {
    expect(twin("/cctv-camera", "utm_source=fb&utm_campaign=x&fbclid=abc&gclid=1")).toBeNull();
    expect(twin("/cctv-camera", "_rsc=1a2b")).toBeNull();
  });

  it("sends a query the page reads to the twin, in the right locale", () => {
    expect(twin("/cctv-camera", "sort=price_asc")).toBe(`/en/${QUERY_SEGMENT}/cctv-camera`);
    expect(twin("/bn/cctv-camera/ip-camera", "page=2&_rsc=1")).toBe(
      `/bn/${QUERY_SEGMENT}/cctv-camera/ip-camera`,
    );
    expect(twin("/hikvision-ipc2102-4mp", "variant=x")).toBe(
      `/en/${QUERY_SEGMENT}/hikvision-ipc2102-4mp`,
    );
    expect(twin("/brand/dahua", "page=2")).toBe(`/en/${QUERY_SEGMENT}/brand/dahua`);
    expect(twin("/brands", "q=hik")).toBe(`/en/${QUERY_SEGMENT}/brands`);
    expect(twin("/bn/price-list/cctv-camera", "brand=dahua")).toBe(
      `/bn/${QUERY_SEGMENT}/price-list/cctv-camera`,
    );
  });

  it("leaves the shop's other routes alone", () => {
    for (const path of [
      "/",
      "/search",
      "/compare",
      "/account/login",
      "/checkout",
      "/stores/dhaka",
    ]) {
      expect(twin(path, "q=x")).toBeNull();
    }
    expect(twin("/opengraph-image", "a1b2c3")).toBeNull();
    // Only the shapes the catalogue routes serve.
    expect(twin("/brand/dahua/extra", "page=2")).toBeNull();
    expect(twin("/brands/x", "q=hik")).toBeNull();
  });

  it("lists every route folder next to the catch-all", () => {
    const folders = (dir: string) =>
      readdirSync(fileURLToPath(new URL(dir, import.meta.url)), { withFileTypes: true })
        .map((e) => (e.isDirectory() ? e.name : e.name.replace(/\.tsx?$/, "")))
        .filter((n) => !["[...rest]", "%5Fq", "layout", "page", "error", "not-found"].includes(n));
    const found = [
      ...folders("../src/app/[locale]/"),
      ...folders("../src/app/(checkout)/[locale]/"),
    ].sort();
    expect(found).toEqual([...OWN_ROUTES].sort());
  });
});

describe("hasPageQuery, isCleanQuery, isQueryRoutePath", () => {
  it("tells a page query from tags", () => {
    expect(hasPageQuery(new URLSearchParams("UTM_Source=x"))).toBe(false);
    expect(hasPageQuery(new URLSearchParams("in_stock=1"))).toBe(true);
  });

  it("is clean only without values", () => {
    expect(isCleanQuery({})).toBe(true);
    expect(isCleanQuery({ sort: undefined })).toBe(true);
    expect(isCleanQuery({ sort: "price_asc" })).toBe(false);
  });

  it("spots a direct request for the internal twins", () => {
    expect(isQueryRoutePath(`/${QUERY_SEGMENT}/cctv-camera`, locales)).toBe(true);
    expect(isQueryRoutePath(`/bn/${QUERY_SEGMENT}/brands`, locales)).toBe(true);
    expect(isQueryRoutePath(`/en/${QUERY_SEGMENT}`, locales)).toBe(true);
    expect(isQueryRoutePath("/cctv-camera", locales)).toBe(false);
  });
});
