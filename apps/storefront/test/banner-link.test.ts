import { describe, expect, it } from "vitest";
import { bannerLinkAllowed } from "../src/lib/catalog/hero.ts";

// A home banner's own button link (issue 1081) is used only for a page this shop has.

const categoryPaths = new Set(["/cctv-camera", "/cctv-camera/ip-camera"]);
const handles = new Set(["cctv-camera", "ip-camera"]);
const contentPaths = { faq: "/faq", warranty: "/warranty" };
const allowed = (link: string, hasText = (slug: string) => slug === "faq") =>
  bannerLinkAllowed(link, categoryPaths, handles, contentPaths, hasText);

describe("banner link target (issue 1081)", () => {
  it("accepts category pages, price lists of known categories, fixed routes and info pages with text", () => {
    for (const link of [
      "/cctv-camera",
      "/cctv-camera/ip-camera",
      "/price-list/ip-camera",
      "/deals",
      "/brands",
      "/stores",
      "/",
      "/faq",
    ]) {
      expect(allowed(link), link).toBe(true);
    }
  });

  it("refuses unknown routes, another site and info pages without text", () => {
    for (const link of [
      "//evil.example",
      "/no-such-page",
      "/price-list/unknown",
      "/warranty",
      "/cctv-camera/",
      "/search",
      "https://evil.example",
    ]) {
      expect(allowed(link), link).toBe(false);
    }
  });
});
