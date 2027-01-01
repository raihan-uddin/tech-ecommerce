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
    ).toEqual(["v1", "v3"]);
  });

  it("reads a selector's update, and input nested under data", () => {
    const update = {
      selector: { id: "prod_1" },
      update: { variants: [{ id: "v1", manage_inventory: "true" }] },
    };
    expect(variantsSwitchedOn(update)).toEqual(["v1"]);
    expect(variantsSwitchedOn({ data: update })).toEqual(["v1"]);
  });

  it("nothing for a write without variants, a new variant, or no input", () => {
    expect(variantsSwitchedOn({ products: [{ id: "prod_1", title: "x" }] })).toEqual([]);
    expect(variantsSwitchedOn({ products: [{ variants: [{ manage_inventory: true }] }] })).toEqual(
      [],
    );
    expect(variantsSwitchedOn(undefined)).toEqual([]);
  });
});
