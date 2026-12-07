import { saleQuantityError, saleUnit } from "../sale-unit";
import { saleUnitVariantIds, storeSaleUnit, withSaleUnits } from "../store-sale-unit";
import { cardSaleUnit } from "../search/documents";

describe("sale unit (issue 840)", () => {
  const metre = { soldBy: "metre", min: 5, step: 5 } as const;
  const piece = { soldBy: "piece" } as const;

  it("the shared rules load: the variant's setting, else the product's imported unit", () => {
    expect(saleUnit({ sold_by: "metre", metre_min: 5, metre_step: 5 }, null)).toEqual(metre);
    expect(saleUnit(null, { unit: "m" })).toEqual({ soldBy: "metre", min: 1, step: 1 });
    expect(saleUnit({ sold_by: "piece" }, { unit: "m" })).toEqual(piece);
  });

  it("refusals say the rule", () => {
    expect(saleQuantityError(metre, 10)).toBeNull();
    expect(saleQuantityError(metre, 3)).toBe("This item is sold by the metre: the least is 5 m");
    expect(saleQuantityError(metre, 7)).toBe(
      "This item is sold by the metre in steps of 5 m from 5 m",
    );
    expect(saleQuantityError(piece, 2)).toBeNull();
    expect(saleQuantityError(piece, 1.5)).toBe("The quantity must be a whole number");
  });

  it("the search card follows the variant whose price it shows", () => {
    const perMetre = { metadata: { sold_by: "metre", metre_min: 5 } };
    const coil = { metadata: { sold_by: "piece" } };
    const priced = (amount: number) => ({
      calculated_price: { calculated_amount: amount, original_amount: amount },
    });
    expect(
      cardSaleUnit(
        [
          { ...coil, ...priced(6500) },
          { ...perMetre, ...priced(25) },
        ],
        {},
      ),
    ).toEqual({ soldBy: "metre", min: 5, step: 1 });
    expect(cardSaleUnit([{ ...coil, ...priced(6500) }], { unit: "m" })).toEqual(piece);
    // No price at all: the first variant.
    expect(cardSaleUnit([perMetre, coil], null)).toMatchObject({ soldBy: "metre" });
    expect(cardSaleUnit([], { unit: "m" })).toEqual({ soldBy: "metre", min: 1, step: 1 });
  });

  it("Store API bodies: every variant and line gets sale_unit, nothing else changes", () => {
    const units = new Map([
      ["v_m", storeSaleUnit(metre)],
      ["v_p", storeSaleUnit(piece)],
    ]);
    const body = {
      products: [{ id: "p", variants: [{ id: "v_m" }, { id: "v_other" }] }, { id: "q" }],
      cart: { id: "c", items: [{ id: "l", variant_id: "v_p", quantity: 2 }, { id: "custom" }] },
      orders: [{ items: [{ variant_id: "v_m" }] }],
      count: 2,
    };
    expect(saleUnitVariantIds(body).sort()).toEqual(["v_m", "v_other", "v_p"]);
    expect(withSaleUnits(body, units)).toEqual({
      products: [
        {
          id: "p",
          variants: [
            { id: "v_m", sale_unit: { sold_by: "metre", min: 5, step: 5 } },
            { id: "v_other" },
          ],
        },
        { id: "q" },
      ],
      cart: {
        id: "c",
        items: [
          {
            id: "l",
            variant_id: "v_p",
            quantity: 2,
            sale_unit: { sold_by: "piece", min: 1, step: 1 },
          },
          { id: "custom" },
        ],
      },
      orders: [
        { items: [{ variant_id: "v_m", sale_unit: { sold_by: "metre", min: 5, step: 5 } }] },
      ],
      count: 2,
    });
    expect(saleUnitVariantIds({})).toEqual([]);
  });
});
