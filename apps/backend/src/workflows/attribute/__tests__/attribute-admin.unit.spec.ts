import { defaultDisplay } from "../category-attribute-link";
import { removedInUse } from "../update-attribute";

const opt = (value: string) => ({ value, label: { en: value } });

describe("removedInUse (issue 1125)", () => {
  const used = new Map([
    ["2.8mm", 3],
    ["3.6mm", 0],
  ]);

  it("lists only removed values that products still use, with the count", () => {
    expect(removedInUse([opt("2.8mm"), opt("3.6mm"), opt("6mm")], [opt("6mm")], used)).toEqual([
      { value: "2.8mm", products: 3 },
    ]);
  });

  it("adding, keeping and relabelling options is always fine", () => {
    expect(
      removedInUse(
        [opt("2.8mm")],
        [{ value: "2.8mm", label: { en: "2.8 mm" } }, opt("12mm")],
        used,
      ),
    ).toEqual([]);
    expect(removedInUse(null, [opt("x")], used)).toEqual([]);
  });
});

describe("defaultDisplay", () => {
  it("a slider for numbers, checkboxes for everything else", () => {
    expect(defaultDisplay("number")).toBe("range");
    for (const t of ["enum", "enum_multi", "boolean", "text"]) {
      expect(defaultDisplay(t)).toBe("checkbox");
    }
  });
});
