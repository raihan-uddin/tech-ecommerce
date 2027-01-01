import { describe, expect, it } from "vitest";
import {
  advancedChanges,
  advancedErrors,
  advancedOf,
  afterSave,
  canonicalCheckPath,
  canonicalSearch,
  canonicalToCheck,
  descriptionSuggestion,
  previewsOf,
  seoChanges,
  seoCounter,
  seoErrors,
  seoFormOf,
  serpCut,
  serpUrl,
  sharingImageSrc,
  titleBnSuggestion,
  titleSuggestion,
  type SeoForm,
} from "../src/lib/seo.ts";

const empty: SeoForm = seoFormOf({});
const product = {
  title: "Dome Camera 4MP",
  description: "A 4 MP dome camera for indoor use.",
  handle: "dome-camera-4mp",
  brand: { id: "brand_1", name: "Acme Vision" },
  metadata: {
    model_number: "DC-4MP",
    features: ["Night vision up to 30 m.", "  Human detection ", 7, ""],
    title_bn: "ডোম ক্যামেরা 4MP",
  } as Record<string, unknown>,
};

describe("seoFormOf", () => {
  it("reads the five keys from metadata, text only", () => {
    expect(seoFormOf({ seo_title: "T", og_image: 5, other: "x" })).toEqual({
      seo_title: "T",
      seo_title_bn: "",
      seo_description: "",
      seo_description_bn: "",
      og_image: "",
    });
    expect(seoFormOf(null)).toEqual(empty);
  });
});

describe("seoCounter", () => {
  it("is fine up to what Google shows, a warning above, an error past the hard limit", () => {
    expect(seoCounter("seo_title", "a".repeat(60))).toMatchObject({
      count: 60,
      shown: 60,
      tone: "ok",
    });
    expect(seoCounter("seo_title_bn", "a".repeat(61)).tone).toBe("warn");
    expect(seoCounter("seo_title", "a".repeat(121)).tone).toBe("error");
    expect(seoCounter("seo_description", "a".repeat(155))).toMatchObject({
      shown: 155,
      tone: "ok",
    });
    expect(seoCounter("seo_description_bn", "a".repeat(321)).tone).toBe("error");
  });

  it("counts a Bangla conjunct as one character", () => {
    expect(seoCounter("seo_title_bn", "ক্ষ").count).toBe(1);
  });
});

describe("seoChanges", () => {
  it("sends only what changed, trimmed; an emptied field is sent as empty", () => {
    const saved = { ...empty, seo_title: "Old", og_image: "/media/a.jpg" };
    expect(seoChanges(saved, saved)).toEqual({});
    expect(seoChanges(saved, { ...saved, seo_title: " Old " })).toEqual({});
    expect(seoChanges(saved, { ...saved, seo_title: " New ", og_image: "" })).toEqual({
      seo_title: "New",
      og_image: "",
    });
  });
});

describe("seoErrors", () => {
  it("refuses what the server's schema refuses, per field", () => {
    expect(seoErrors({})).toEqual({});
    expect(seoErrors({ seo_title: "Fine" })).toEqual({});
    expect(seoErrors({ seo_title: "a".repeat(121) })).toEqual({ seo_title: "too_long" });
    expect(seoErrors({ seo_description_bn: "<b>x</b>" })).toEqual({ seo_description_bn: "html" });
    expect(seoErrors({ og_image: "http://x.example/a.jpg" })).toEqual({ og_image: "og_image" });
    expect(seoErrors({ og_image: "javascript:alert(1)" })).toEqual({ og_image: "og_image" });
    expect(seoErrors({ og_image: "https://media.example/a.jpg" })).toEqual({});
    expect(seoErrors({ og_image: "/media/a.jpg" })).toEqual({});
    expect(seoErrors({ og_image: "" })).toEqual({});
  });
});

describe("serpCut and serpUrl", () => {
  it("cuts at a whole word with an ellipsis, never inside a character", () => {
    expect(serpCut("short  text ", 60)).toBe("short text");
    expect(serpCut("one two three four five six", 20)).toBe("one two three four…");
    expect([...serpCut("ক্ষ".repeat(10), 5)].join("")).toBe(`${"ক্ষ".repeat(4)}…`);
  });

  it("shows the shop host and the path parts, or the path alone", () => {
    expect(serpUrl("shop.example", "/bn/dome")).toBe("shop.example › bn › dome");
    expect(serpUrl("", "/dome")).toBe("/dome");
    expect(serpUrl("bad host", "/dome")).toBe("/dome");
  });
});

describe("previewsOf", () => {
  it("falls back to the name and description; Bangla to the English override first", () => {
    const [en, bn] = previewsOf(empty, product, "shop.example");
    expect(en).toEqual({
      lang: "en",
      url: "shop.example › dome-camera-4mp",
      title: "Dome Camera 4MP",
      description: "A 4 MP dome camera for indoor use.",
    });
    expect(bn).toMatchObject({ lang: "bn", url: "shop.example › bn › dome-camera-4mp" });
    expect(bn.title).toBe("Dome Camera 4MP");

    const form = { ...empty, seo_title: "EN title", seo_description_bn: "বাংলা বিবরণ" };
    const [en2, bn2] = previewsOf(form, product, "");
    expect(en2.title).toBe("EN title");
    expect(bn2.title).toBe("EN title");
    expect(bn2.description).toBe("বাংলা বিবরণ");
    expect(en2.url).toBe("/dome-camera-4mp");
  });

  it("cuts a long title about where Google does", () => {
    const [en] = previewsOf({ ...empty, seo_title: "word ".repeat(30) }, product, "");
    expect(en.title.endsWith("…")).toBe(true);
    expect([...en.title].length).toBeLessThanOrEqual(60);
  });
});

describe("suggestions", () => {
  it("title: brand before and model after the name when it lacks them", () => {
    expect(titleSuggestion(product, "")).toBe("Acme Vision Dome Camera 4MP DC-4MP");
    expect(titleSuggestion({ ...product, title: "Acme Vision dome dc-4mp" }, "")).toBe(
      "Acme Vision dome dc-4mp",
    );
    // Nothing to suggest when the field already says it.
    expect(titleSuggestion(product, "Acme Vision Dome Camera 4MP DC-4MP ")).toBeNull();
    expect(titleSuggestion({ ...product, brand: null, metadata: {} }, "")).toBe("Dome Camera 4MP");
  });

  it("Bangla title only from a Bangla name", () => {
    expect(titleBnSuggestion(product, "")).toBe("Acme Vision ডোম ক্যামেরা 4MP DC-4MP");
    expect(titleBnSuggestion({ ...product, metadata: {} }, "")).toBeNull();
  });

  it("description: whole key features while they fit a result", () => {
    expect(descriptionSuggestion(product, "")).toBe(
      "Acme Vision Dome Camera 4MP DC-4MP: Night vision up to 30 m. Human detection.",
    );
    const many = {
      ...product,
      metadata: { features: Array.from({ length: 20 }, (_, i) => `Feature number ${i}`) },
    };
    const text = descriptionSuggestion(many, "")!;
    expect([...text].length).toBeLessThanOrEqual(155);
    expect(text.endsWith(".")).toBe(true);
    expect(descriptionSuggestion({ ...product, metadata: {} }, "")).toBeNull();
  });
});

describe("advanced (issue 2363)", () => {
  const saved = advancedOf({ canonical_url: "/other", gtin: "4006381333931", seo_noindex: true });

  it("reads the keys; the feed is on unless switched off", () => {
    expect(advancedOf(null)).toEqual({
      canonical_url: "",
      merchant_feed: true,
      gtin: "",
      noindex: false,
    });
    expect(advancedOf({ merchant_feed: false }).merchant_feed).toBe(false);
    expect(saved).toMatchObject({ canonical_url: "/other", noindex: true });
  });

  it("sends only what changed; Hide from Google goes on its own", () => {
    expect(advancedChanges(saved, saved)).toEqual({ seo: {}, noindex: null });
    expect(
      advancedChanges(saved, { ...saved, canonical_url: " /new ", merchant_feed: false }),
    ).toEqual({ seo: { canonical_url: "/new", merchant_feed: false }, noindex: null });
    expect(advancedChanges(saved, { ...saved, noindex: false })).toEqual({
      seo: {},
      noindex: false,
    });
  });

  it("refuses what the server's schema refuses; a full link is left to the server", () => {
    expect(advancedErrors({})).toEqual({});
    expect(advancedErrors({ canonical_url: "/ok-page" })).toEqual({});
    expect(advancedErrors({ canonical_url: "" })).toEqual({});
    expect(advancedErrors({ canonical_url: "no-slash" })).toEqual({ canonical_url: "canonical" });
    expect(advancedErrors({ canonical_url: "/a?b=1" })).toEqual({ canonical_url: "canonical" });
    expect(advancedErrors({ canonical_url: "https://shop.example/page" })).toEqual({});
    expect(advancedErrors({ gtin: "4006381333931" })).toEqual({});
    expect(advancedErrors({ gtin: "4006-3813 33931" })).toEqual({});
    expect(advancedErrors({ gtin: "4006381333932" })).toEqual({ gtin: "gtin" });
    expect(advancedErrors({ gtin: "" })).toEqual({});
  });

  it("checks only a path of this shop that is not the product's own", () => {
    expect(canonicalToCheck(" /other ", "dome")).toBe("/other");
    expect(canonicalToCheck("/dome", "dome")).toBeNull();
    expect(canonicalToCheck("", "dome")).toBeNull();
    expect(canonicalToCheck("https://x.example/a", "dome")).toBeNull();
    expect(canonicalCheckPath("/a b", "dome")).toBe(
      "/admin/seo/canonical-check?path=%2Fa%20b&handle=dome",
    );
  });

  it("searches products by the words typed, not by a link", () => {
    expect(canonicalSearch("/acme-dome")).toBe("acme-dome");
    expect(canonicalSearch("Acme")).toBe("Acme");
    expect(canonicalSearch("a")).toBe("");
    expect(canonicalSearch("https://x.example/a")).toBe("");
    expect(canonicalSearch("x".repeat(150))).toHaveLength(100);
  });
});

describe("afterSave", () => {
  const sent = { seo_title: "A  b", og_image: "" };
  const stored = { ...seoFormOf({}), seo_title: "A b" };

  it("takes what the server stored for the sent keys", () => {
    const form = { ...seoFormOf({}), seo_title: "A  b", seo_description: "typed" };
    const out = afterSave(form, sent, stored);
    expect(out.saved).toEqual({ seo_title: "A b", og_image: "" });
    // The field still showing what was sent shows the stored text; others stay as typed.
    expect(out.form.seo_title).toBe("A b");
    expect(out.form.seo_description).toBe("typed");
  });

  it("keeps what was typed while the save ran", () => {
    const form = { ...seoFormOf({}), seo_title: "A b c", og_image: "/new.jpg" };
    const out = afterSave(form, sent, stored);
    expect(out.form.seo_title).toBe("A b c");
    expect(out.form.og_image).toBe("/new.jpg");
    expect(out.saved.seo_title).toBe("A b");
  });
});

describe("sharingImageSrc", () => {
  it("puts a path of the shop on the shop's host", () => {
    expect(sharingImageSrc("/media/a.jpg", "shop.example")).toBe(
      "https://shop.example/media/a.jpg",
    );
    expect(sharingImageSrc("https://cdn.example/a.jpg", "shop.example")).toBe(
      "https://cdn.example/a.jpg",
    );
    expect(sharingImageSrc("/media/a.jpg", "")).toBeNull();
    expect(sharingImageSrc("//evil.example/a.jpg", "shop.example")).toBeNull();
    expect(sharingImageSrc("", "shop.example")).toBeNull();
  });
});
