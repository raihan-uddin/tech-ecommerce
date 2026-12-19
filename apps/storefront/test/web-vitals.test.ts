import { describe, expect, it } from "vitest";
import { localeOf, pageTypeOf, vitalEvent } from "../src/lib/web-vitals.ts";

const m = (over: Partial<Parameters<typeof vitalEvent>[0]> = {}) => ({
  name: "LCP",
  value: 1834.6,
  rating: "good",
  id: "v5-1",
  navigationType: "navigate",
  ...over,
});
const at = (page_type: string, locale: "en" | "bn" = "en") => ({
  page_type,
  locale,
  client: "shop-a",
});

describe("vitalEvent (issue 555)", () => {
  it("maps a metric to the web_vitals params, in whole milliseconds, with page type, locale and client", () => {
    expect(vitalEvent(m(), at("home"))).toEqual({
      metric_name: "LCP",
      metric_value: 1835,
      metric_rating: "good",
      metric_id: "v5-1",
      page_type: "home",
      locale: "en",
      client: "shop-a",
      navigation_type: "navigate",
      non_interaction: true,
    });
    expect(vitalEvent(m(), at("product", "bn"))).toMatchObject({
      page_type: "product",
      locale: "bn",
    });
  });

  it("sends only these keys: nothing about the visitor or the address", () => {
    expect(Object.keys(vitalEvent(m(), at("cart"))!).sort()).toEqual([
      "client",
      "locale",
      "metric_id",
      "metric_name",
      "metric_rating",
      "metric_value",
      "navigation_type",
      "non_interaction",
      "page_type",
    ]);
  });

  it("writes CLS times 1000 so a fraction survives GA4's number handling", () => {
    expect(
      vitalEvent(m({ name: "CLS", value: 0.0734, rating: "good" }), at("product"))?.metric_value,
    ).toBe(73);
    expect(vitalEvent(m({ name: "CLS", value: 0 }), at("home"))?.metric_value).toBe(0);
  });

  it("sends INP, FCP and TTFB, and leaves out FID, unknown names, bad values and ratings", () => {
    for (const name of ["INP", "FCP", "TTFB"])
      expect(vitalEvent(m({ name }), at("cart"))).not.toBeNull();
    expect(vitalEvent(m({ name: "FID" }), at("cart"))).toBeNull();
    expect(vitalEvent(m({ name: "Next.js-hydration" }), at("cart"))).toBeNull();
    expect(vitalEvent(m({ value: Number.NaN }), at("cart"))).toBeNull();
    expect(vitalEvent(m({ value: -1 }), at("cart"))).toBeNull();
    expect(vitalEvent(m({ rating: "meh" }), at("cart"))).toBeNull();
    expect(vitalEvent(m({ rating: undefined }), at("cart"))).toBeNull();
  });

  it("omits navigation_type when there is none", () => {
    expect(vitalEvent(m({ navigationType: undefined }), at("home"))).not.toHaveProperty(
      "navigation_type",
    );
  });
});

describe("localeOf", () => {
  it("bn only for <html lang=bn>; anything else is en", () => {
    expect(localeOf("bn")).toBe("bn");
    for (const lang of ["en", "", null, undefined, "bn-BD", "fr"])
      expect(localeOf(lang)).toBe("en");
  });
});

describe("pageTypeOf", () => {
  it("uses the page's own mark for product and category, over the address", () => {
    expect(pageTypeOf("/cctv-camera/ip-camera", "category")).toBe("category");
    expect(pageTypeOf("/cctv-camera/ip-camera/some-camera", "product")).toBe("product");
    expect(pageTypeOf("/cart", "product")).toBe("product");
  });

  it("ignores any other mark and reads the first segment, with or without /bn", () => {
    expect(pageTypeOf("/", null)).toBe("home");
    expect(pageTypeOf("/bn", undefined)).toBe("home");
    expect(pageTypeOf("/bn/", null)).toBe("home");
    expect(pageTypeOf("/search", "weird")).toBe("search");
    expect(pageTypeOf("/bn/checkout/payment/return", null)).toBe("checkout");
    expect(pageTypeOf("/account/orders/abc", null)).toBe("account");
    expect(pageTypeOf("/brand/hikvision", null)).toBe("brand");
    expect(pageTypeOf("/privacy", null)).toBe("info");
    expect(pageTypeOf("/bn/returns", null)).toBe("info");
  });

  it("never sends an address or a name for a page it does not know", () => {
    expect(pageTypeOf("/some-category/some-product", null)).toBe("other");
  });
});
