import { variantsSwitchedOn } from "../count-again";

// Issue 2427: which variants a write of `updateProductsStep` switches counting on for.
describe("variantsSwitchedOn", () => {
  it("reads every product's variants, with the flag as Medusa takes it", () => {
    expect(
      variantsSwitchedOn({
        products: [
          { id: "prod_1", variants: [{ id: "v1", manage_inventory: true }, { id: "v2" }] },
          { id: "prod_2", variants: [{ id: "v3", manage_inventory: "TRUE" }] },
          { id: "prod_3", variants: [{ id: "v4", manage_inventory: false }] },
          { id: "prod_4" },
        ],
      }),
    ).toEqual([
      { variant_id: "v1", product_id: "prod_1" },
      { variant_id: "v3", product_id: "prod_2" },
    ]);
  });

  it("reads a selector's update, and input nested under data", () => {
    const update = {
      selector: { id: "prod_1" },
      update: { variants: [{ id: "v1", manage_inventory: "true" }] },
    };
    const v1 = [{ variant_id: "v1", product_id: "prod_1" }];
    expect(variantsSwitchedOn(update)).toEqual(v1);
    expect(variantsSwitchedOn({ data: update })).toEqual(v1);
  });

  it("no product when the write names none or several (issue 2473)", () => {
    const variants = [{ id: "v1", manage_inventory: true }];
    const none = [{ variant_id: "v1", product_id: null }];
    expect(
      variantsSwitchedOn({ selector: { id: ["prod_1", "prod_2"] }, update: { variants } }),
    ).toEqual(none);
    expect(variantsSwitchedOn({ selector: { status: "draft" }, update: { variants } })).toEqual(
      none,
    );
    expect(variantsSwitchedOn({ selector: { id: ["prod_1"] }, update: { variants } })).toEqual([
      { variant_id: "v1", product_id: "prod_1" },
    ]);
    expect(variantsSwitchedOn({ products: [{ variants }] })).toEqual(none);
  });

  it("nothing for a write without variants, a new variant, or no input", () => {
    expect(variantsSwitchedOn({ products: [{ id: "prod_1", title: "x" }] })).toEqual([]);
    expect(variantsSwitchedOn({ products: [{ variants: [{ manage_inventory: true }] }] })).toEqual(
      [],
    );
    expect(variantsSwitchedOn(undefined)).toEqual([]);
  });
});
