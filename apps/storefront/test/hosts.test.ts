import { describe, expect, it } from "vitest";
import { assertSiteUrl, isProductionHost } from "../src/lib/hosts.ts";

const domains = ["shop.test"];

describe("isProductionHost", () => {
  it("accepts the production domain and its www form, with or without a port", () => {
    expect(isProductionHost("shop.test", domains)).toBe(true);
    expect(isProductionHost("WWW.Shop.test:443", domains)).toBe(true);
  });

  it("treats staging, previews, localhost and a missing host as non-production", () => {
    expect(isProductionHost("staging.shop.test", domains)).toBe(false);
    expect(isProductionHost("localhost:3000", domains)).toBe(false);
    expect(isProductionHost("shop.test.evil.example", domains)).toBe(false);
    expect(isProductionHost(null, domains)).toBe(false);
  });
});

describe("assertSiteUrl", () => {
  it("accepts the domain and its subdomains (staging)", () => {
    expect(() => assertSiteUrl("https://shop.test", domains)).not.toThrow();
    expect(() => assertSiteUrl("https://staging.shop.test", domains)).not.toThrow();
  });

  it("rejects other hosts, look-alikes and localhost", () => {
    expect(() => assertSiteUrl("http://localhost:3000", domains)).toThrow(/not one of/);
    expect(() => assertSiteUrl("https://evilshop.test", domains)).toThrow(/not one of/);
    expect(() => assertSiteUrl("not a url", domains)).toThrow(/not a valid URL/);
  });
});
