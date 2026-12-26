import { VariantsQuery } from "../admin/builder/variants/route";
import { BUILDER_ACCESSORY_KEYS } from "../../lib/settings/schemas";

// Builder rules reads the saved accessories' names with one id per slot (#1341 review H1): with
// the rack and monitor there are 7 slots, and all 7 saved must still load.
describe("GET /admin/builder/variants ids", () => {
  const id = (i: number) => `variant_01JX${String(i).padStart(22, "0")}`;
  const ids = (n: number) => Array.from({ length: n }, (_, i) => id(i)).join(",");

  it("has one slot per accessory key, rack and monitor included", () => {
    expect(BUILDER_ACCESSORY_KEYS).toEqual(
      expect.arrayContaining(["balun", "power_adapter_12v", "rack", "monitor"]),
    );
    expect(BUILDER_ACCESSORY_KEYS).toHaveLength(7);
  });

  it("takes all 18 saved products (7 accessories, 11 door products), not one more", () => {
    const all = VariantsQuery.safeParse({ ids: ids(18) });
    expect(all.success).toBe(true);
    expect(all.success && all.data.ids).toHaveLength(18);
    expect(VariantsQuery.safeParse({ ids: ids(19) }).success).toBe(false);
  });
});
