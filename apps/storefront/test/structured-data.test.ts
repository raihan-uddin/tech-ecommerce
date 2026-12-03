import { describe, expect, it } from "vitest";
import { organizationJsonLd, websiteJsonLd } from "../src/lib/structured-data.ts";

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

describe("websiteJsonLd", () => {
  it("SearchAction points at the search page in the page's locale", () => {
    expect(
      websiteJsonLd({
        name: "Shop",
        home: "https://shop.test/bn",
        search: "https://shop.test/bn/search",
      }),
    ).toMatchObject({
      "@type": "WebSite",
      url: "https://shop.test/bn",
      potentialAction: {
        "@type": "SearchAction",
        target: { urlTemplate: "https://shop.test/bn/search?q={search_term_string}" },
        "query-input": "required name=search_term_string",
      },
    });
  });
});
