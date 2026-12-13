import { contentWrite, mergeBrandContent } from "../brand-content";

describe("mergeBrandContent (#164)", () => {
  it("sets the keys sent and keeps the others", () => {
    expect(mergeBrandContent({ seo_title: "Old", faqs: [1] }, { seo_title: "New" })).toEqual({
      seo_title: "New",
      faqs: [1],
    });
  });

  it("an empty string, list or object removes the key", () => {
    expect(
      mergeBrandContent(
        { seo_title: "A", faqs: [1], bottom_text: { en: "x", bn: "" } },
        {
          seo_title: "",
          faqs: [],
        },
      ),
    ).toEqual({ bottom_text: { en: "x", bn: "" } });
  });

  it("nothing left is null, and no saved content starts empty", () => {
    expect(mergeBrandContent({ seo_title: "A" }, { seo_title: "" })).toBeNull();
    expect(mergeBrandContent(null, { og_image: "/a.jpg" })).toEqual({ og_image: "/a.jpg" });
  });
});

describe("contentWrite (#164)", () => {
  it("sends each dropped key as null, because the update merges into the saved object", () => {
    expect(contentWrite({ seo_title: "A", faqs: [1] }, { faqs: [2] })).toEqual({
      seo_title: null,
      faqs: [2],
    });
    expect(contentWrite(null, { og_image: "/a.jpg" })).toEqual({ og_image: "/a.jpg" });
    expect(contentWrite({ seo_title: "A" }, null)).toBeNull();
  });

  it("a key removed earlier (saved as null) is not carried into the merge", () => {
    expect(mergeBrandContent({ seo_title: null, faqs: [1] }, { og_image: "/a.jpg" })).toEqual({
      faqs: [1],
      og_image: "/a.jpg",
    });
    expect(mergeBrandContent({ seo_title: null }, { faqs: [] })).toBeNull();
  });
});
