import { describe, expect, it } from "vitest";
import {
  effectiveHomeBanners,
  homeBannersSchema,
  isActive,
  linkedSlideProducts,
  SHOWN,
  STORED_MAX,
} from "../src/home-banners.ts";
import { validateSetting } from "../src/settings.ts";

const NOW = Date.parse("2026-12-14T06:00:00Z");
const slide = (category: string, extra: object = {}) => ({
  category,
  tab: { en: category },
  title: { en: `${category} title` },
  cta: { en: "Shop" },
  ...extra,
});
const banner = (category: string, extra: object = {}) => ({
  category,
  title: { en: category },
  cta: { en: "Shop" },
  ...extra,
});
const clientHome = {
  heroSlides: [slide("from-client")],
  heroBanners: [banner("client-side")],
  promoBanners: [banner("client-promo")],
};

describe("home banners setting (issue 1081)", () => {
  it("accepts the client.json fields plus link, switch, dates and photos", () => {
    const ok = homeBannersSchema.safeParse({
      heroSlides: [
        slide("wifi-camera", {
          image: "https://media.shop.example/banners/hero.webp",
          imageMobile: "/brand/banners/hero-mobile.webp",
          link: "/deals",
          startsAt: "2026-12-20T00:00:00+06:00",
          endsAt: "2026-12-31T23:59:00+06:00",
        }),
      ],
      promoBanners: [banner("ups-power", { tone: "teal", enabled: false })],
    });
    expect(ok.success).toBe(true);
    expect(validateSetting("home_banners", {}).ok).toBe(true);
  });

  it("artwork: needs an image (and a slide its phone image); Bangla images are optional photos", () => {
    const img = "/brand/banners/hero.webp";
    const phone = "/brand/banners/hero-m.webp";
    expect(
      homeBannersSchema.safeParse({
        heroSlides: [
          slide("a", {
            artwork: true,
            image: img,
            imageMobile: phone,
            imageBn: "/brand/banners/hero-bn.webp",
            imageMobileBn: "/brand/banners/hero-m-bn.webp",
          }),
        ],
        heroBanners: [banner("b", { artwork: true, image: img, imageBn: img })],
      }).success,
    ).toBe(true);
    const bad = [
      { heroSlides: [slide("a", { artwork: true })] },
      { heroSlides: [slide("a", { artwork: true, image: img })] }, // no phone image
      { heroBanners: [banner("b", { artwork: true })] },
      // A Bangla image with an English phone image needs the Bangla phone image.
      { heroSlides: [slide("a", { image: img, imageMobile: phone, imageBn: img })] },
      { heroSlides: [slide("a", { imageBn: "/brand/logo.svg" })] },
    ];
    for (const value of bad)
      expect(homeBannersSchema.safeParse(value).success, JSON.stringify(value)).toBe(false);
    expect(
      homeBannersSchema.safeParse({ heroSlides: [slide("a", { artwork: false })] }).success,
    ).toBe(true);
  });

  it("the shown slides are all artwork or none; so are the side banners (switched off ones do not count)", () => {
    const art = {
      artwork: true,
      image: "/brand/banners/h.webp",
      imageMobile: "/brand/banners/m.webp",
    };
    const ok = (v: unknown) => homeBannersSchema.safeParse(v).success;
    expect(ok({ heroSlides: [slide("a", art), slide("b", art)] })).toBe(true);
    expect(ok({ heroSlides: [slide("a"), slide("b")] })).toBe(true);
    expect(ok({ heroSlides: [slide("a", art), slide("b")] })).toBe(false);
    expect(ok({ heroSlides: [slide("a", art), slide("b", { enabled: false })] })).toBe(true);
    const side = { artwork: true, image: "/brand/banners/s.webp" };
    expect(ok({ heroBanners: [banner("a", side), banner("b")] })).toBe(false);
    expect(ok({ heroBanners: [banner("a", side), banner("b", side)] })).toBe(true);
  });

  it("refuses bad photos, links, dates, tones and too many entries", () => {
    const bad = [
      { heroSlides: [slide("x", { image: "http://media.shop.example/a.webp" })] },
      { heroSlides: [slide("x", { image: "/brand/logo.svg" })] },
      { heroSlides: [slide("x", { image: "javascript:alert(1)" })] },
      { heroBanners: [banner("x", { link: "https://evil.example" })] },
      // Protocol-relative (another site to a browser), empty segments, trailing slash, case.
      { heroBanners: [banner("x", { link: "//evil.example" })] },
      { heroBanners: [banner("x", { link: "/deals//x" })] },
      { heroBanners: [banner("x", { link: "/deals/" })] },
      { heroBanners: [banner("x", { link: "/Deals" })] },
      {
        heroBanners: [
          banner("x", { startsAt: "2026-12-31T00:00:00Z", endsAt: "2026-12-01T00:00:00Z" }),
        ],
      },
      { promoBanners: [banner("x", { tone: "pink" })] },
      { promoBanners: [banner("x", { title: { en: "" } })] },
      { heroSlides: Array.from({ length: STORED_MAX + 1 }, (_, i) => slide(`c${i}`)) },
      { other: [] },
    ];
    for (const value of bad)
      expect(homeBannersSchema.safeParse(value).success, JSON.stringify(value)).toBe(false);
  });

  it("is active when switched on and inside its dates", () => {
    expect(isActive({}, NOW)).toBe(true);
    expect(isActive({ enabled: false }, NOW)).toBe(false);
    expect(isActive({ startsAt: "2026-12-15T00:00:00Z" }, NOW)).toBe(false);
    expect(isActive({ endsAt: "2026-12-14T06:00:00Z" }, NOW)).toBe(false);
    expect(
      isActive({ startsAt: "2026-12-01T00:00:00Z", endsAt: "2026-12-31T00:00:00Z" }, NOW),
    ).toBe(true);
  });

  it("uses the setting's active entries per list it holds, client.json for the rest", () => {
    const setting = {
      heroSlides: [
        slide("off", { enabled: false }),
        slide("later", { startsAt: "2027-01-01T00:00:00Z" }),
        ...["a", "b", "c", "d", "e"].map((c) => slide(c)),
      ],
    };
    const home = effectiveHomeBanners(setting, clientHome, NOW);
    expect(home.valid).toBe(true);
    expect(home.heroSlides.map((s) => s.category)).toEqual(["a", "b", "c", "d"]);
    expect(home.heroSlides).toHaveLength(SHOWN.heroSlides);
    expect(home.heroBanners).toBe(clientHome.heroBanners);
    expect(home.promoBanners).toBe(clientHome.promoBanners);
  });

  describe("a slide linked to a product (issue 330)", () => {
    const setting = {
      heroSlides: [
        slide("a", { product: "cam-sold-out" }),
        slide("b"),
        slide("c", { product: "cam-in-stock" }),
        slide("d", { product: "cam-unpublished" }),
        slide("e"),
        slide("f"),
        slide("off", { product: "cam-other", enabled: false }),
      ],
    };
    const shown = (h: string) => h === "cam-in-stock";

    it("accepts a product handle on a hero slide only", () => {
      const ok = (v: unknown) => homeBannersSchema.safeParse(v).success;
      expect(ok(setting)).toBe(true);
      expect(ok({ heroSlides: [slide("a", { product: "Not A Handle" })] })).toBe(false);
      expect(ok({ heroBanners: [banner("a", { product: "cam" })] })).toBe(false);
    });

    it("names each linked product once, switched-off slides included", () => {
      expect(linkedSlideProducts(setting)).toEqual([
        "cam-sold-out",
        "cam-in-stock",
        "cam-unpublished",
        "cam-other",
      ]);
      expect(linkedSlideProducts(null)).toEqual([]);
      expect(linkedSlideProducts({ heroSlides: [{ category: "BAD" }] })).toEqual([]);
    });

    it("drops the slide while its product is out of stock or unpublished; the next one moves up", () => {
      const home = effectiveHomeBanners(setting, clientHome, NOW, shown);
      // In the stored order, cut to SHOWN after the stock rule: the first slide is "b".
      expect(home.heroSlides.map((s) => s.category)).toEqual(["b", "c", "e", "f"]);
    });

    it("applies the schedule and the stock rule together", () => {
      const both = {
        heroSlides: [
          slide("later", { product: "cam-in-stock", startsAt: "2027-01-01T00:00:00Z" }),
          slide("ended", { product: "cam-in-stock", endsAt: "2026-12-01T00:00:00Z" }),
          slide("now", {
            product: "cam-in-stock",
            startsAt: "2026-12-01T00:00:00Z",
            endsAt: "2026-12-31T00:00:00Z",
          }),
        ],
      };
      const cats = (f?: (h: string) => boolean) =>
        effectiveHomeBanners(both, clientHome, NOW, f).heroSlides.map((s) => s.category);
      expect(cats(shown)).toEqual(["now"]);
      expect(cats(() => false)).toEqual([]);
    });

    it("leaves an empty list when every slide drops out: the page shows its shop slide, never client.json's", () => {
      const all = { heroSlides: [slide("a", { product: "x" }), slide("b", { product: "y" })] };
      const home = effectiveHomeBanners(all, clientHome, NOW, () => false);
      expect(home.heroSlides).toEqual([]);
      expect(home.valid).toBe(true);
      // The other lists do not depend on stock.
      expect(home.heroBanners).toBe(clientHome.heroBanners);
    });

    it("keeps every slide when stock could not be read", () => {
      const home = effectiveHomeBanners(setting, clientHome, NOW);
      expect(home.heroSlides.map((s) => s.category)).toEqual(["a", "b", "c", "d"]);
    });
  });

  it("falls back to client.json for a missing or invalid setting", () => {
    expect(effectiveHomeBanners(null, clientHome, NOW).heroSlides).toBe(clientHome.heroSlides);
    const invalid = effectiveHomeBanners({ heroSlides: [{ category: "BAD" }] }, clientHome, NOW);
    expect(invalid.valid).toBe(false);
    expect(invalid.heroSlides).toBe(clientHome.heroSlides);
  });

  it("an empty list in the setting means none from client.json either", () => {
    expect(effectiveHomeBanners({ promoBanners: [] }, clientHome, NOW).promoBanners).toEqual([]);
  });
});

describe("banner text length with fee placeholders (issue 1544)", () => {
  const withSubtitle = (en: string) =>
    homeBannersSchema.safeParse({ heroSlides: [slide("cod", { subtitle: { en } })] }).success;
  it("counts a placeholder as the amount it shows, not its name", () => {
    const fees =
      "Pay only when you receive your order. Delivery {{delivery.insideDhaka}} inside Dhaka, {{delivery.outsideDhaka}} outside Dhaka.";
    expect(fees.length).toBeGreaterThan(120);
    expect(withSubtitle(fees)).toBe(true);
    expect(withSubtitle("x".repeat(120))).toBe(true);
    expect(withSubtitle("x".repeat(121))).toBe(false);
    expect(withSubtitle(`${"x".repeat(115)} {{delivery.insideDhaka}}`)).toBe(false);
    // Never an unbounded string of placeholders.
    expect(withSubtitle("{{a}}".repeat(70))).toBe(false);
  });
});
