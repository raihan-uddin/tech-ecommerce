import { describe, expect, it } from "vitest";
import { getAlternates, localePath, pageAlternates } from "../src/i18n/alternates.ts";

const origin = "https://shop.test";

describe("localePath", () => {
  it("keeps English unprefixed and puts Bangla under /bn", () => {
    expect(localePath("/", "en")).toBe("/");
    expect(localePath("/", "bn")).toBe("/bn");
    expect(localePath("/cctv-camera", "en")).toBe("/cctv-camera");
    expect(localePath("/cctv-camera/", "bn")).toBe("/bn/cctv-camera");
  });
});

describe("getAlternates", () => {
  it("returns en, bn and x-default absolute URLs", () => {
    expect(getAlternates("/cctv-camera", origin, ["en", "bn"])).toEqual({
      en: "https://shop.test/cctv-camera",
      bn: "https://shop.test/bn/cctv-camera",
      "x-default": "https://shop.test/cctv-camera",
    });
  });

  it("home page", () => {
    expect(getAlternates("/", origin, ["en", "bn"])).toEqual({
      en: "https://shop.test/",
      bn: "https://shop.test/bn",
      "x-default": "https://shop.test/",
    });
  });
});

describe("pageAlternates", () => {
  it("is self-canonical per locale", () => {
    expect(pageAlternates("/brand/dahua", "bn", origin, ["en", "bn"])?.canonical).toBe(
      "https://shop.test/bn/brand/dahua",
    );
  });

  it("omits hreflang when the client has only English", () => {
    expect(pageAlternates("/", "en", origin, ["en"])?.languages).toBeUndefined();
  });
});
