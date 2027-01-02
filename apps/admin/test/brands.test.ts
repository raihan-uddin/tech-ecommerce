import { describe, expect, it } from "vitest";
import {
  brandRights,
  detailsChanges,
  detailsErrors,
  detailsOf,
  emptyFaq,
  emptySeries,
  handleFrom,
  isOtherBrands,
  isTaken,
  listPath,
  parseParams,
  textChanges,
  textErrors,
  textsOf,
  toSearch,
  withContent,
  type Brand,
} from "../src/lib/brands.ts";
import { BRANDS } from "../src/lib/messages.ts";

const brand: Brand = {
  id: "brand_1",
  name: "Acme",
  handle: "acme",
  logo_url: null,
  website: null,
  is_active: true,
  rank: 2,
  description: { en: "Cameras", bn: "" },
  content: { seo_title: "Acme cameras", best_sellers: ["dome"], genuine: true },
  updated_at: "2027-01-02T08:00:00.000Z",
};

describe("the list's URL", () => {
  it("keeps the search and the page, and asks the API for 50 from there", () => {
    const params = parseParams(new URLSearchParams("q=%20acme%20&page=3"));
    expect(params).toEqual({ q: "acme", page: 3 });
    expect(toSearch(params)).toBe("q=acme&page=3");
    expect(listPath(params)).toBe("/admin/brands?limit=50&offset=100&q=acme");
    expect(toSearch({ q: "", page: 1 })).toBe("");
    for (const page of ["0", "-1", "1.5", "x", "99999999"]) {
      expect(parseParams(new URLSearchParams({ page })).page).toBe(1);
    }
  });
});

it("one brand is “1 brand”", () => {
  expect([BRANDS.summary("1"), BRANDS.summary("1,001")]).toEqual(["1 brand", "1,001 brands"]);
});

describe("rights", () => {
  it("text needs catalogue.edit, or edit_content with content.publish (route table)", () => {
    const of = (...has: string[]) => brandRights(new Set(has));
    expect(of("catalogue.view")).toEqual({ edit: false, text: false });
    expect(of("catalogue.edit_content")).toEqual({ edit: false, text: false });
    expect(of("catalogue.edit_content", "content.publish")).toEqual({ edit: false, text: true });
    expect(of("catalogue.edit")).toEqual({ edit: true, text: true });
  });
});

describe("the brand itself", () => {
  it("sends only what changed, a cleared logo or website as null", () => {
    const saved = detailsOf({ ...brand, website: "https://acme.example", logo_url: "https://x/l" });
    expect(detailsChanges(saved, { ...saved, name: " Acme " })).toEqual({});
    expect(detailsChanges(saved, { ...saved, rank: "5", website: " ", logo_url: "" })).toEqual({
      rank: 5,
      website: null,
      logo_url: null,
    });
  });

  it("says what the server would refuse", () => {
    const form = detailsOf(brand);
    expect(detailsErrors(form)).toEqual({});
    const wrong = { ...form, name: " ", handle: "Acme!", website: "acme.example", rank: "1.5" };
    expect(Object.keys(detailsErrors(wrong)).sort()).toEqual(["handle", "name", "rank", "website"]);
    expect(detailsErrors({ ...form, rank: "1000001" })).toHaveProperty("rank");
    expect(detailsErrors({ ...form, website: "javascript:alert(1)" })).toHaveProperty("website");
  });

  it("makes the address as the server does; a Bangla name leaves it to the person", () => {
    expect(handleFrom("  Acme Vision (BD) ")).toBe("acme-vision-bd");
    expect(handleFrom("Café")).toBe("cafe");
    expect(handleFrom("একমি")).toBe("");
  });

  it("knows the server's two refusals it can place at a field", () => {
    expect(isTaken("Another brand already has this name or handle.")).toBe(true);
    expect(isOtherBrands("best_sellers: not products of this brand: x")).toBe(true);
    expect(isTaken(null) || isOtherBrands(null)).toBe(false);
  });
});

describe("the page's texts", () => {
  const saved = textsOf(brand);

  it("each card sends its own changed keys, and the heading with its text", () => {
    const form = { ...saved, seo_title: "New", genuine: false, best_sellers: ["a", "b"] };
    expect(textChanges("seo", saved, form)).toEqual({ seo_title: "New" });
    expect(textChanges("badges", saved, form)).toEqual({ genuine: false });
    expect(textChanges("best", saved, form)).toEqual({ best_sellers: ["a", "b"] });
    expect(textChanges("intro", saved, form)).toEqual({});
    const heading = { ...saved, bottom_heading: { en: "Why", bn: "" } };
    expect(textChanges("bottom", saved, heading)).toEqual({
      bottom_heading: { en: "Why", bn: "" },
      bottom_text: { en: "", bn: "" },
    });
  });

  it("an empty row is not a change; a wrong row is named by its place on the screen", () => {
    expect(textChanges("faqs", saved, { ...saved, faqs: [emptyFaq()] })).toEqual({});
    const form = {
      ...saved,
      faqs: [emptyFaq(), { q: { en: "Genuine?", bn: "" }, a: { en: "", bn: "" } }],
      series: [emptySeries(), { label: { en: "Pro", bn: "" }, href: "https://other.example" }],
    };
    expect(Object.keys(textErrors(textChanges("faqs", saved, form), form))[0]).toMatch(
      /^faqs\.1\./,
    );
    expect(textErrors(textChanges("series", saved, form), form)).toEqual({
      "series.1.href": BRANDS.problems.series_link,
    });
  });

  it("says too long, HTML and half a heading in words", () => {
    const long = { ...saved, description: { en: "x".repeat(1001), bn: "" } };
    expect(textErrors(textChanges("intro", saved, long), long)).toEqual({
      "description.en": BRANDS.problems.too_long(1000),
    });
    const html = { ...saved, seo_title: "<b>Acme</b>" };
    expect(textErrors(textChanges("seo", saved, html), html)).toEqual({
      seo_title: BRANDS.problems.html,
    });
    const half = { ...saved, bottom_heading: { en: "Why", bn: "" } };
    expect(Object.values(textErrors(textChanges("bottom", saved, half), half))).toEqual([
      BRANDS.problems.both,
    ]);
  });

  it("takes a save's answer: sent keys replaced, a cleared one gone, the rest kept", () => {
    const next = withContent(brand, {
      content: { seo_title: null, description: null },
      updated_at: "2027-01-02T09:00:00.000Z",
    });
    expect(next.updated_at).toBe("2027-01-02T09:00:00.000Z");
    expect(textsOf(next)).toMatchObject({
      seo_title: "",
      description: { en: "", bn: "" },
      genuine: true,
    });
  });
});
