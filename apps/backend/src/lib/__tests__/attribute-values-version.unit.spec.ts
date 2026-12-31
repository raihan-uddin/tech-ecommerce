import { SetProductAttributesBody } from "../../api/admin/products/[id]/attributes/route";
import { attributeValuesVersion } from "../attribute-values-version";

const row = (attribute_id: string, v: Partial<Record<string, unknown>> = {}) => ({
  attribute_id,
  value_text: null,
  value_list: null,
  value_number: null,
  value_bool: null,
  ...v,
});

describe("the version of a product's attribute values (issue 2347)", () => {
  it("stands for the values only: not their order, ids or how a number is stored", () => {
    const a = [row("attr_a", { value_text: "2MP" }), row("attr_b", { value_number: "4" })];
    const b = [
      { ...row("attr_b", { value_number: 4 }), id: "x" },
      row("attr_a", { value_text: "2MP" }),
    ];
    expect(attributeValuesVersion(a)).toBe(attributeValuesVersion(b));
    expect(attributeValuesVersion(a)).toMatch(/^[0-9a-f]{32}$/);
  });

  it("moves on with any change of a value, a list's order, an added or a removed value", () => {
    const base = [row("attr_a", { value_list: ["a", "b"] }), row("attr_b", { value_bool: true })];
    const v = attributeValuesVersion(base);
    for (const other of [
      [row("attr_a", { value_list: ["b", "a"] }), row("attr_b", { value_bool: true })],
      [row("attr_a", { value_list: ["a", "b"] }), row("attr_b", { value_bool: false })],
      [row("attr_a", { value_list: ["a", "b"] })],
      [...base, row("attr_c", { value_text: "x" })],
      [],
    ]) {
      expect(attributeValuesVersion(other)).not.toBe(v);
    }
    // A text "4" is not the number 4.
    expect(attributeValuesVersion([row("attr_a", { value_text: "4" })])).not.toBe(
      attributeValuesVersion([row("attr_a", { value_number: 4 })]),
    );
  });

  it("the save takes an optional expected_version", () => {
    expect(SetProductAttributesBody.safeParse({ values: [] }).success).toBe(true);
    expect(
      SetProductAttributesBody.safeParse({ values: [], expected_version: "abc" }).success,
    ).toBe(true);
    expect(SetProductAttributesBody.safeParse({ values: [], expected_version: "" }).success).toBe(
      false,
    );
    expect(SetProductAttributesBody.safeParse({ values: [], expected_version: 1 }).success).toBe(
      false,
    );
  });
});
