import { describe, expect, it } from "vitest";
import type { BusinessSettings } from "../src/lib/data/settings.ts";
import {
  breadcrumbListJsonLd,
  itemListJsonLd,
  localBusiness,
  organizationJsonLd,
  websiteJsonLd,
} from "../src/lib/structured-data.ts";

// #263: home Organization + WebSite JSON-LD; contact details only from admin settings.

const base = {
  name: "Shop",
  origin: "https://shop.test",
  logo: "https://shop.test/brand/logo.svg",
};

describe("organizationJsonLd", () => {
  it("without settings: name, url and logo only (nothing invented)", () => {
    expect(organizationJsonLd({ ...base, settings: null })).toEqual({
      "@context": "https://schema.org",
      "@type": "Organization",
      name: "Shop",
      url: "https://shop.test",
      logo: "https://shop.test/brand/logo.svg",
    });
  });

  it("with settings: legal name, customer service contact and social profiles", () => {
    const org = organizationJsonLd({
      ...base,
      settings: {
        legal_name: "Shop Ltd.",
        hotline: "01700-000000",
        emails: { support: "support@example.com" },
        social: { facebook: "https://facebook.com/shop", youtube: "" },
      },
    });
    expect(org).toMatchObject({
      legalName: "Shop Ltd.",
      contactPoint: {
        "@type": "ContactPoint",
        contactType: "customer service",
        telephone: "01700-000000",
        email: "support@example.com",
      },
      sameAs: ["https://facebook.com/shop"],
    });
  });
});

describe("tax numbers (issue 366)", () => {
  const ld = (legal: BusinessSettings["legal"]) => [
    organizationJsonLd({ ...base, settings: legal ? { legal } : {} }),
    localBusiness(legal ? { legal } : {}, "https://shop.test/contact", "Shop"),
  ];

  it("has the TIN and BIN the shop entered, on both records", () => {
    for (const d of ld({ tin: "000000000000", bin: " 000000000 " }))
      expect(d).toMatchObject({ taxID: "000000000000", vatID: "000000000" });
  });

  it("leaves out a number that is not entered, and the other legal ids", () => {
    for (const d of [...ld(undefined), ...ld({ tin: "", bin: " ", trade_licence: "TRAD/0000" })]) {
      expect(d).not.toHaveProperty("taxID");
      expect(d).not.toHaveProperty("vatID");
      expect(JSON.stringify(d)).not.toContain("TRAD/0000");
    }
  });
});

describe("websiteJsonLd", () => {
  it("site name and home URL in the page's locale, no search box promise", () => {
    expect(websiteJsonLd({ name: "Shop", home: "https://shop.test/bn" })).toEqual({
      "@context": "https://schema.org",
      "@type": "WebSite",
      name: "Shop",
      url: "https://shop.test/bn",
    });
  });
});

describe("localBusiness", () => {
  const url = "https://shop.test/stores/dhaka";

  it("builds the ElectronicsStore from English settings, with no rating", () => {
    const ld = localBusiness(
      {
        trading_name: { en: "Sample Store", bn: "স্যাম্পল স্টোর" },
        hotline: "01700-000000",
        emails: { info: "info@example.com", support: "support@example.com" },
        address: {
          en: { shop: "Shop 1", building: "Sample Tower", city: "Dhaka", postcode: "1200" },
          country: "BD",
          lat: 23.78,
          lng: 90.41,
        },
        opening_hours: [
          { day: "sat", open: "10:00", close: "20:00" },
          { day: "fri", closed: true },
        ],
      },
      url,
      "Shop",
    );
    expect(ld).toEqual({
      "@context": "https://schema.org",
      "@type": "ElectronicsStore",
      name: "Sample Store",
      url,
      telephone: "01700-000000",
      email: "info@example.com",
      address: {
        "@type": "PostalAddress",
        streetAddress: "Shop 1, Sample Tower, Dhaka",
        addressLocality: "Dhaka",
        postalCode: "1200",
        addressCountry: "BD",
      },
      geo: { "@type": "GeoCoordinates", latitude: 23.78, longitude: 90.41 },
      openingHoursSpecification: [
        {
          "@type": "OpeningHoursSpecification",
          dayOfWeek: "https://schema.org/Saturday",
          opens: "10:00",
          closes: "20:00",
        },
      ],
    });
  });

  it("uses the Bangla trading name on /bn, falling back to en then site.name; English unchanged (issue 1304)", () => {
    const both = { trading_name: { en: "Sample Store", bn: "স্যাম্পল স্টোর" } };
    expect(localBusiness(both, url, "Shop", "bn").name).toBe("স্যাম্পল স্টোর");
    expect(localBusiness(both, url, "Shop", "en").name).toBe("Sample Store");
    expect(localBusiness(both, url, "Shop").name).toBe("Sample Store");

    const enOnly = { trading_name: { en: "Sample Store", bn: "   " } };
    expect(localBusiness(enOnly, url, "Shop", "bn").name).toBe("Sample Store");
    expect(localBusiness(enOnly, url, "Shop", "en").name).toBe("Sample Store");

    const neither = { trading_name: { en: "", bn: "" } };
    expect(localBusiness(neither, url, "Shop", "bn").name).toBe("Shop");
    expect(localBusiness(neither, url, "Shop", "en").name).toBe("Shop");
    expect(localBusiness({}, url, "Shop", "bn").name).toBe("Shop");
    expect(localBusiness({}, url, "Shop", "en").name).toBe("Shop");
  });

  it("uses the Bangla address on /bn and the English one on /en (issue 1278)", () => {
    const settings = {
      address: {
        en: { shop: "Shop 202", building: "Anamika Concord", city: "Dhaka", postcode: "1000" },
        bn: { shop: "শপ-২০২", building: "অনামিকা কনকর্ড", city: "ঢাকা", postcode: "1000" },
        country: "BD",
      },
    };
    const bn = localBusiness(settings, url, "Shop", "bn");
    expect(bn.address).toMatchObject({
      streetAddress: "শপ-২০২, অনামিকা কনকর্ড, ঢাকা",
      addressLocality: "ঢাকা",
      postalCode: "1000",
    });
    const en = localBusiness(settings, url, "Shop", "en");
    expect(en.address).toMatchObject({
      streetAddress: "Shop 202, Anamika Concord, Dhaka",
      addressLocality: "Dhaka",
    });
    expect(localBusiness(settings, url, "Shop").address).toEqual(en.address);
  });

  it("falls back to the English address on /bn when there are no Bangla lines", () => {
    const ld = localBusiness(
      { address: { en: { shop: "Shop 1", city: "Dhaka" } } },
      url,
      "Shop",
      "bn",
    );
    expect(ld.address).toMatchObject({ streetAddress: "Shop 1, Dhaka", addressLocality: "Dhaka" });
  });

  it("names no country when settings have none, and falls back to the display name", () => {
    const ld = localBusiness({ address: { en: { city: "Dhaka" } } }, url, "Shop");
    expect(ld.name).toBe("Shop");
    expect(ld.address).toEqual({
      "@type": "PostalAddress",
      streetAddress: "Dhaka",
      addressLocality: "Dhaka",
      postalCode: undefined,
    });
    expect(ld).not.toHaveProperty("geo");
  });

  it("leaves out null coordinates, empty text and empty opening hours (issue 247)", () => {
    const ld = localBusiness(
      {
        trading_name: { en: "" },
        hotline: "",
        emails: { info: "" },
        address: {
          en: { city: "Dhaka", postcode: "" },
          country: "",
          lat: null,
          lng: null,
        },
        opening_hours: [{ day: "fri", closed: true }],
      } as never,
      url,
      "Shop",
    );
    expect(ld).toEqual({
      "@context": "https://schema.org",
      "@type": "ElectronicsStore",
      name: "Shop",
      url,
      address: { "@type": "PostalAddress", streetAddress: "Dhaka", addressLocality: "Dhaka" },
    });
    for (const k of ["geo", "openingHoursSpecification", "telephone", "email"]) {
      expect(ld).not.toHaveProperty(k);
    }
    expect(JSON.stringify(ld)).not.toMatch(/""|null/);
  });

  it("needs both coordinates to be finite numbers before it writes geo, and no address at all when empty", () => {
    const one = localBusiness({ address: { en: {}, lat: 23.7, lng: null } } as never, url, "Shop");
    expect(one).not.toHaveProperty("geo");
    expect(one).not.toHaveProperty("address");
    const nan = localBusiness({ address: { en: {}, lat: NaN, lng: 90 } } as never, url, "Shop");
    expect(nan).not.toHaveProperty("geo");
    const ok = localBusiness({ address: { en: {}, lat: 0, lng: 0 } } as never, url, "Shop");
    expect(ok.geo).toEqual({ "@type": "GeoCoordinates", latitude: 0, longitude: 0 });
  });
});

describe("breadcrumbListJsonLd (issue 852)", () => {
  it("builds 1-indexed schema.org BreadcrumbList items for English and Bangla", () => {
    const crumbs = [
      { name: "Home", path: "/" },
      { name: "CCTV Camera", path: "/cctv-camera" },
      { name: "IP Camera", path: "/cctv-camera/ip-camera" },
    ];
    expect(breadcrumbListJsonLd(crumbs, "en", "https://shop.test")).toEqual({
      "@context": "https://schema.org",
      "@type": "BreadcrumbList",
      itemListElement: [
        { "@type": "ListItem", position: 1, name: "Home", item: "https://shop.test" },
        {
          "@type": "ListItem",
          position: 2,
          name: "CCTV Camera",
          item: "https://shop.test/cctv-camera",
        },
        {
          "@type": "ListItem",
          position: 3,
          name: "IP Camera",
          item: "https://shop.test/cctv-camera/ip-camera",
        },
      ],
    });
    expect(breadcrumbListJsonLd(crumbs.slice(0, 2), "bn", "https://shop.test")).toEqual({
      "@context": "https://schema.org",
      "@type": "BreadcrumbList",
      itemListElement: [
        { "@type": "ListItem", position: 1, name: "Home", item: "https://shop.test/bn" },
        {
          "@type": "ListItem",
          position: 2,
          name: "CCTV Camera",
          item: "https://shop.test/bn/cctv-camera",
        },
      ],
    });
  });
});

describe("itemListJsonLd (issues 146, 164)", () => {
  const rows = [
    { path: "/cam-a", title: "Cam A" },
    { path: "/cam-b", title: "Cam B" },
  ];

  it("lists this page's rows: positions and the count are those of the whole list", () => {
    // Page 2 of a 30-row list at 20 a page: two of its rows, ranks 21 and 22.
    expect(itemListJsonLd(rows, 21, 30, "bn", "https://shop.test")).toEqual({
      "@context": "https://schema.org",
      "@type": "ItemList",
      numberOfItems: 30,
      itemListElement: [
        { "@type": "ListItem", position: 21, url: "https://shop.test/bn/cam-a", name: "Cam A" },
        { "@type": "ListItem", position: 22, url: "https://shop.test/bn/cam-b", name: "Cam B" },
      ],
    });
  });

  it("an empty listing has no ItemList", () => {
    expect(itemListJsonLd([], 1, 0, "en", "https://shop.test")).toBeNull();
  });
});
