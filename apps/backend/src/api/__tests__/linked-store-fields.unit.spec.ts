import { linkedStoreFields } from "../middlewares";

describe("linkedStoreFields: exact allowlist for linked store product fields", () => {
  it("expands a group wildcard to the group's public fields only", () => {
    expect(linkedStoreFields("+brand.*")).toEqual([
      "brand.id",
      "brand.name",
      "brand.handle",
      "brand.logo_url",
    ]);
    expect(linkedStoreFields("+variants.price_info.*")).toEqual([
      "variants.price_info.call_for_price",
      "variants.price_info.card_amount",
    ]);
  });

  it("an attribute's public fields include its winner rule (issue 194) and spec group (issue 1500)", () => {
    expect(linkedStoreFields("+attribute_values.attribute.*")).toEqual([
      "attribute_values.attribute.key",
      "attribute_values.attribute.label",
      "attribute_values.attribute.unit",
      "attribute_values.attribute.type",
      "attribute_values.attribute.options",
      "attribute_values.attribute.better",
      "attribute_values.attribute.spec_group",
    ]);
  });

  it("keeps exact allowed fields", () => {
    expect(
      linkedStoreFields("+attribute_values.attribute.key,attribute_values.value_text"),
    ).toEqual(["attribute_values.attribute.key", "attribute_values.value_text"]);
  });

  it("drops anything that walks through a link or is not listed", () => {
    expect(
      linkedStoreFields(
        "+brand.products.*,+brand.products.variants.prices.*,+brand.website,+brand.*.*,+variants.variant_cost.*,*brand,+brand",
      ),
    ).toEqual([]);
    expect(linkedStoreFields(undefined)).toEqual([]);
  });
});
