import {
  attributesBody,
  enumChoices,
  fieldError,
  parseTaka,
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
  it("a stored value that is not in the list is named, so staff can choose another (issue 1818)", () => {
    const listed = { ...def("enum"), options: [{ value: "both", label: { en: "Both", bn: "" } }] };
    expect(fieldError(listed, "semi-outdoor")?.en).toContain("“semi-outdoor” is not in the list");
    expect(fieldError(listed, "both")).toBeNull();
    expect(fieldError(listed, null)).toBeNull();
    expect(fieldError(def("enum"), "IP67")).toBeNull(); // no list: any text
    const labels = (d: AttributeDef, v: string | null) => enumChoices(d, v).map((o) => o.label);
    expect(labels(listed, "Weatherproof")).toEqual([
      { en: "Both", bn: "" },
      { en: "Weatherproof (not in the list)", bn: "Weatherproof (তালিকায় নেই)" },
    ]);
    for (const v of ["both", null]) expect(labels(listed, v)).toHaveLength(1);
    expect(labels(def("enum"), "IP67")).toEqual([{ en: "IP67", bn: "IP67" }]);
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
