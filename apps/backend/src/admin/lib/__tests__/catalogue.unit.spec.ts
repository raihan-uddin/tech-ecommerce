import {
  CATEGORY_NOTE_MAX,
  attributesBody,
  categoryNoteError,
  categoryNoteFromMetadata,
  categoryNotePatch,
  fieldError,
  parseTaka,
  seoFromMetadata,
  seoPatch,
  slugify,
  toField,
  toValue,
  type AttributeDef,
} from "../catalogue";

const def = (type: AttributeDef["type"], id: string = type): AttributeDef => ({
  id,
  key: id,
  label: { en: id, bn: id },
  type,
  unit: null,
  options: null,
});

describe("typed attribute values", () => {
  it("multi-select keeps every chosen value (enum_multi)", () => {
    expect(toValue(def("enum_multi"), ["poe", "12v"])).toEqual({
      attribute_id: "enum_multi",
      value: ["poe", "12v"],
    });
    expect(toValue(def("enum_multi"), [])).toBeNull();
    expect(toField(def("enum_multi"), { attribute_id: "x", value_list: ["poe"] })).toEqual(["poe"]);
  });
  it("numbers are sent as numbers and round-trip as text", () => {
    expect(toValue(def("number"), " 4 ")).toEqual({ attribute_id: "number", value: 4 });
    expect(toField(def("number"), { attribute_id: "x", value_number: 2.8 })).toBe("2.8");
    expect(fieldError(def("number"), "4mp")).toEqual({
      en: "Enter a number",
      bn: "একটি সংখ্যা লিখুন",
    });
    expect(fieldError(def("number"), "4")).toBeNull();
  });
  it("yes/no and text", () => {
    expect(toValue(def("boolean"), false)).toEqual({ attribute_id: "boolean", value: false });
    expect(toValue(def("boolean"), null)).toBeNull();
    expect(toValue(def("text"), "  IP67 ")).toEqual({ attribute_id: "text", value: "IP67" });
    expect(toValue(def("enum"), "")).toBeNull();
  });
  it("full-replace body drops empty fields", () => {
    const defs = [def("enum", "a"), def("number", "b"), def("enum_multi", "c")];
    expect(attributesBody(defs, { a: "dome", b: "", c: ["poe"] })).toEqual({
      values: [
        { attribute_id: "a", value: "dome" },
        { attribute_id: "c", value: ["poe"] },
      ],
    });
  });
});

describe("SEO fields", () => {
  it("reads metadata safely", () => {
    expect(seoFromMetadata(null)).toEqual({
      seo_title: "",
      seo_description: "",
      seo_noindex: false,
    });
    expect(seoFromMetadata({ seo_title: "T", seo_noindex: true }).seo_noindex).toBe(true);
  });
  it("sends only changed keys, so a Writer never sends seo_noindex", () => {
    const before = seoFromMetadata({ seo_title: "Old" });
    expect(seoPatch(before, { ...before, seo_title: " New " })).toEqual({ seo_title: "New" });
    expect(seoPatch(before, before)).toBeNull();
    expect(seoPatch(before, { ...before, seo_noindex: true })).toEqual({ seo_noindex: true });
  });
});

describe("parseTaka", () => {
  it.each([
    ["1,18,500", 118500],
    ["৳ 2500", 2500],
    ["", null],
    ["12.5", undefined],
    ["abc", undefined],
  ])("%p → %p", (s, n) => expect(parseTaka(s)).toBe(n));
});

describe("slugify", () => {
  it.each([
    ["TP-Link", "tp-link"],
    ["Hikvision", "hikvision"],
    ["  Dahua Technology ", "dahua-technology"],
  ])("%p → %p", (a, b) => expect(slugify(a)).toBe(b));
});

describe("category note fields (issue 976)", () => {
  it("reads plain strings from metadata safely", () => {
    expect(categoryNoteFromMetadata(null)).toEqual({ note: "", note_bn: "" });
    expect(categoryNoteFromMetadata({ note: "Hello", note_bn: 123 })).toEqual({
      note: "Hello",
      note_bn: "",
    });
  });

  it("validates plain text length against CATEGORY_NOTE_MAX", () => {
    expect(categoryNoteError({ note: "a".repeat(CATEGORY_NOTE_MAX), note_bn: "" })).toBeNull();
    expect(
      categoryNoteError({ note: `  ${"a".repeat(CATEGORY_NOTE_MAX)}  `, note_bn: "" }),
    ).toBeNull();
    expect(categoryNoteError({ note: "a".repeat(CATEGORY_NOTE_MAX + 1), note_bn: "" })).toEqual({
      en: `Keep each note within ${CATEGORY_NOTE_MAX} characters`,
      bn: `প্রতিটি নোট ${CATEGORY_NOTE_MAX} অক্ষরের মধ্যে রাখুন`,
    });
    expect(categoryNoteError({ note: "", note_bn: "অ".repeat(CATEGORY_NOTE_MAX + 1) })).toEqual({
      en: `Keep each note within ${CATEGORY_NOTE_MAX} characters`,
      bn: `প্রতিটি নোট ${CATEGORY_NOTE_MAX} অক্ষরের মধ্যে রাখুন`,
    });
  });

  it("builds a minimal patch, collapsing whitespace and clearing empty values", () => {
    const before = categoryNoteFromMetadata({ note: "Old\nnote", note_bn: "" });
    expect(categoryNotePatch(before, { note: "Old   note", note_bn: "   " })).toBeNull();
    expect(categoryNotePatch(before, { note: "New\n line ", note_bn: "নতুন" })).toEqual({
      note: "New line",
      note_bn: "নতুন",
    });
    expect(categoryNotePatch(before, { note: "  ", note_bn: "" })).toEqual({ note: "" });
    expect(
      categoryNotePatch(before, { note: "a".repeat(CATEGORY_NOTE_MAX + 1), note_bn: "" }),
    ).toBeNull();
  });
});
