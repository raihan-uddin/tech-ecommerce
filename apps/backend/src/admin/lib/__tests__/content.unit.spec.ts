import {
  categoryFormFrom,
  categoryPatch,
  changedKeys,
  contentErrors,
  emptyFaq,
  noindexFromMetadata,
  seoTextFromMetadata,
} from "../content";

describe("SEO overrides form", () => {
  it("reads metadata safely: only strings, missing keys are empty", () => {
    expect(seoTextFromMetadata(null)).toEqual({
      seo_title: "",
      seo_title_bn: "",
      seo_description: "",
      seo_description_bn: "",
      og_image: "",
    });
    expect(seoTextFromMetadata({ seo_title: "T", og_image: 5 })).toMatchObject({
      seo_title: "T",
      og_image: "",
    });
    expect(noindexFromMetadata({ seo_noindex: true })).toBe(true);
    expect(noindexFromMetadata({ seo_noindex: "true" })).toBe(false);
  });

  it("sends only the changed keys; null when nothing changed", () => {
    const saved = seoTextFromMetadata({ seo_title: "Old" });
    expect(changedKeys(saved, saved)).toBeNull();
    expect(changedKeys(saved, { ...saved, seo_title: "", og_image: "/media/a.jpg" })).toEqual({
      seo_title: "",
      og_image: "/media/a.jpg",
    });
  });

  it("marks what the server would refuse, in English and Bangla", () => {
    const errors = contentErrors("product_seo", {
      seo_title: "x".repeat(121),
      seo_description: "<b>Best</b>",
      og_image: "http://cdn.example.com/a.jpg",
    });
    expect(errors.seo_title!.en).toBe("Too long: use up to 120 characters");
    expect(errors.seo_description!.en).toContain("Plain text only");
    expect(errors.og_image!.en).toContain("https://");
    for (const e of Object.values(errors)) expect(e.bn).not.toBe(e.en);
    expect(contentErrors("product_seo", { seo_title: "Fine" })).toEqual({});
  });
});

describe("category page text form", () => {
  const category = {
    description: "Intro",
    metadata: {
      icon: "camera",
      note: "Note",
      bottom_heading: { en: "About", bn: "" },
      bottom_text: { en: "Text", bn: "" },
      faqs: [{ q: { en: "Q", bn: "" }, a: { en: "A" } }, "junk"],
    },
  };

  it("reads the keys the storefront reads, safely", () => {
    const form = categoryFormFrom(category);
    expect(form).toMatchObject({
      note: "Note",
      note_bn: "",
      description: "Intro",
      description_bn: "",
      bottom_heading: { en: "About", bn: "" },
      seo_title: "",
    });
    expect(form.faqs).toEqual([{ q: { en: "Q", bn: "" }, a: { en: "A", bn: "" } }]);
    expect(categoryFormFrom({}).faqs).toEqual([]);
  });

  it("sends changed keys only; blank question rows are left out", () => {
    const saved = categoryFormFrom({ ...category, metadata: { ...category.metadata, faqs: [] } });
    expect(categoryPatch(saved, saved)).toBeNull();
    expect(categoryPatch(saved, { ...saved, faqs: [emptyFaq()] })).toBeNull();
    expect(categoryPatch(saved, { ...saved, note: "", description_bn: "ভূমিকা" })).toEqual({
      note: "",
      description_bn: "ভূমিকা",
    });
  });

  it("the heading and the text under the products always travel together", () => {
    const saved = categoryFormFrom(category);
    const form = { ...saved, bottom_text: { en: "New text", bn: "" } };
    expect(categoryPatch(saved, form)).toEqual({
      bottom_heading: { en: "About", bn: "" },
      bottom_text: { en: "New text", bn: "" },
    });
  });

  it("marks a half-written block or question at its own field", () => {
    const saved = categoryFormFrom({});
    const patch = categoryPatch(saved, {
      ...saved,
      bottom_heading: { en: "About", bn: "" },
      faqs: [emptyFaq(), { q: { en: "Which one?", bn: "" }, a: { en: "", bn: "" } }],
    });
    const errors = contentErrors("category", patch);
    expect(errors["bottom_text.en"]!.en).toContain("Write both");
    // The blank first row is not sent, so the second row is row 0 of the patch.
    expect(errors["faqs.0.a.en"]!.bn).toContain("দুটোই");
  });
});
