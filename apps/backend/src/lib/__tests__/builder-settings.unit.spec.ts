import type { MedusaContainer } from "@medusajs/framework/types";
import { builderSettingsProblem, builderVariantChoices } from "../builder-settings";

// Builder rules (issue 566): the accessories must be variants that exist; the pickers' lookups.

const A = "variant_01JAAAAAAAAAAAAAAAAA";
const B = "variant_01JBBBBBBBBBBBBBBBBB";

function fake(
  variants: { id: string; title: string; sku?: string; product?: { title: string } }[],
) {
  const listProductVariants = jest.fn(async (filter: { id: string[] }) =>
    variants.filter((v) => filter.id.includes(v.id)),
  );
  const listProducts = jest.fn(async () => [
    {
      id: "prod_1",
      title: "Cat6 cable",
      variants: [{ id: A, title: "305 m", sku: "C6-305" }],
    },
  ]);
  return {
    container: {
      resolve: () => ({ listProductVariants, listProducts }),
    } as unknown as MedusaContainer,
    listProductVariants,
    listProducts,
  };
}

/** The setting with these products chosen, everything else empty. */
function setting(
  accessories: Record<string, string | null>,
  doors: Record<string, { lock?: string; bracket?: string }> = {},
) {
  const door = (d = {}) => ({ lock: null, bracket: null, ...d });
  return {
    accessories,
    security: {
      doors: {
        glass: door(doors.glass),
        wooden: door(doors.wooden),
        metal: door(doors.metal),
        shutter: door(doors.shutter),
      },
      accessories: { exit_button: null, power_supply: null, backup_battery: null },
    },
  } as unknown as Parameters<typeof builderSettingsProblem>[1];
}

describe("the builder setting's products exist", () => {
  it("nothing chosen: nothing to check, no lookup", async () => {
    const { container, listProductVariants } = fake([]);
    const none = setting({ balun: null, cat6_per_m: null });
    expect(await builderSettingsProblem(container, none)).toBeNull();
    expect(listProductVariants).not.toHaveBeenCalled();
  });

  it("names the first product whose variant is missing, by its place in the setting", async () => {
    const { container } = fake([{ id: A, title: "x" }]);
    const problem = (...args: Parameters<typeof setting>) =>
      builderSettingsProblem(container, setting(...args));
    expect(await problem({ balun: A, cat6_per_m: null })).toBeNull();
    expect(await problem({ balun: A, conduit_per_m: B })).toBe(
      "accessories.conduit_per_m: this product variant does not exist",
    );
    expect(await problem({ balun: A }, { metal: { lock: A, bracket: B } })).toBe(
      "security.doors.metal.bracket: this product variant does not exist",
    );
  });
});

describe("a product already saved in the same place", () => {
  it("is not checked, so a deleted one does not stop another change; anywhere else it is", async () => {
    const { container } = fake([{ id: A, title: "x" }]);
    const saved = setting({ balun: B }, { metal: { lock: B } });
    const problem = (...args: Parameters<typeof setting>) =>
      builderSettingsProblem(container, setting(...args), saved);
    expect(await problem({ balun: B, cat6_per_m: A }, { metal: { lock: B } })).toBeNull();
    expect(await problem({ balun: null }, { metal: { lock: B } })).toBeNull();
    expect(await problem({ balun: B }, { wooden: { lock: B } })).toBe(
      "security.doors.wooden.lock: this product variant does not exist",
    );
    expect(await problem({ balun: B, rack: B })).toBe(
      "accessories.rack: this product variant does not exist",
    );
    // A value saved before the Security builder has no `security`.
    const old = { accessories: { balun: B } } as unknown as typeof saved;
    expect(await builderSettingsProblem(container, setting({ balun: B }), old)).toBeNull();
  });
});

describe("accessory picker lookups", () => {
  it("by id: the saved variants with their product's name", async () => {
    const { container } = fake([
      { id: A, title: "Default", sku: "S1", product: { title: "Balun" } },
    ]);
    expect(await builderVariantChoices(container, { ids: [A, B] })).toEqual([
      { id: A, title: "Default", product_title: "Balun", sku: "S1" },
    ]);
  });

  it("by search: variants of the products that match, and nothing for an empty search", async () => {
    const { container, listProducts } = fake([]);
    expect(await builderVariantChoices(container, { q: "  " })).toEqual([]);
    expect(listProducts).not.toHaveBeenCalled();
    expect(await builderVariantChoices(container, { q: "cat6" })).toEqual([
      { id: A, title: "305 m", product_title: "Cat6 cable", sku: "C6-305" },
    ]);
  });
});
