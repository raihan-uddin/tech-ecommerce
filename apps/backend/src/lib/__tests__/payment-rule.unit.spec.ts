import { districtIdOf } from "../bd-district";
import {
  applyPaymentRules,
  itemsTotalWithoutFee,
  LAUNCH_PAYMENT_METHODS,
  paymentShippingError,
  ruleBlocks,
  shippingChoice,
} from "../payment-rule";
import { paymentRules } from "../settings/schemas";

describe("LAUNCH_PAYMENT_METHODS (#625)", () => {
  const types = { delivery: ["shipping"], pickup: ["pickup"] } as const;
  const all = Object.values(LAUNCH_PAYMENT_METHODS)
    .flat()
    .map((m) => m.provider_id);

  it("lists exactly the methods the checkout rule accepts for each shipping choice", () => {
    for (const [shipping, methods] of Object.entries(LAUNCH_PAYMENT_METHODS)) {
      const t = [...types[shipping as keyof typeof types]];
      const listed = methods.map((m) => m.provider_id);
      for (const p of all) {
        expect(paymentShippingError([p], t) === null).toBe(listed.includes(p));
      }
    }
  });

  it("derives the shipping choice from the cart's fulfilment types", () => {
    expect(shippingChoice([])).toBeNull();
    expect(shippingChoice(["shipping"])).toBe("delivery");
    expect(shippingChoice(["pickup"])).toBe("pickup");
    expect(shippingChoice(["pickup", "shipping"])).toBe("delivery");
  });
});

describe("paymentShippingError (#625)", () => {
  it("allows COD with delivery and pay at showroom with pickup", () => {
    expect(paymentShippingError(["pp_system_default"], ["shipping"])).toBeNull();
    expect(paymentShippingError(["pp_showroom_default"], ["pickup"])).toBeNull();
  });

  it("refuses pay at showroom without store pickup", () => {
    expect(paymentShippingError(["pp_showroom_default"], ["shipping"])).toMatch(/store pickup/);
    expect(paymentShippingError(["pp_showroom_default"], [])).toMatch(/store pickup/);
  });

  it("refuses COD with store pickup", () => {
    expect(paymentShippingError(["pp_system_default"], ["pickup"])).toMatch(/home delivery/);
  });
});

describe("admin payment rules (#494)", () => {
  const cod = { provider_id: "pp_system_default", code: "cod" };
  const bkash = { provider_id: "pp_bkash_default", code: "bkash" };
  const ssl = { provider_id: "pp_sslcommerz_default", code: "sslcommerz" };
  const rule = (code: string, over: Record<string, unknown> = {}) => ({
    code,
    name: { en: `${code} EN`, bn: "" },
    min_order: null,
    max_order: null,
    districts: [] as string[],
    fee_percent: 0,
    ...over,
  });
  const cart = (itemTotal: number, district: string | null = null) => ({ itemTotal, district });

  it("hides COD above the max amount, and keeps it at the max itself", () => {
    const rules = [rule("cod", { max_order: 50_000 })];
    expect(ruleBlocks(rules[0], cart(50_000))).toBeNull();
    expect(ruleBlocks(rules[0], cart(50_001))).toBe("max_order");
    expect(applyPaymentRules([cod], rules, cart(50_001), "en")).toEqual([]);
  });

  it("hides a method below its minimum and keeps it at the minimum", () => {
    const r = rule("bkash", { min_order: 500 });
    expect(ruleBlocks(r, cart(499))).toBe("min_order");
    expect(ruleBlocks(r, cart(500))).toBeNull();
  });

  it("hides COD outside its districts once the address is known, never before", () => {
    const r = rule("cod", { districts: ["dhaka", "gazipur"] });
    expect(ruleBlocks(r, cart(1000, "gazipur"))).toBeNull();
    expect(ruleBlocks(r, cart(1000, "sylhet"))).toBe("district");
    expect(ruleBlocks(r, cart(1000, null))).toBeNull();
    expect(applyPaymentRules([cod], [r], cart(1000), "en")[0]!.districts).toEqual([
      "dhaka",
      "gazipur",
    ]);
  });

  it("lists methods in the admin order, unruled ones last", () => {
    const rules = [rule("bkash"), rule("cod")];
    expect(
      applyPaymentRules([cod, ssl, bkash], rules, cart(1000), "en").map((m) => m.code),
    ).toEqual(["bkash", "cod", "sslcommerz"]);
  });

  it("names a method in Bangla for bn, falling back to English when none is set", () => {
    const rules = [
      rule("cod", { name: { en: "Cash on Delivery", bn: "ক্যাশ অন ডেলিভারি" } }),
      rule("bkash"),
    ];
    const bn = applyPaymentRules([cod, bkash], rules, cart(1000), "bn");
    expect(bn.map((m) => m.name)).toEqual(["ক্যাশ অন ডেলিভারি", "bkash EN"]);
    expect(applyPaymentRules([cod], rules, cart(1000), "en")[0]!.name).toBe("Cash on Delivery");
  });

  it("gives every method its built-in name and no limits when nothing is saved", () => {
    const rules = paymentRules(null);
    expect(rules.map((r) => r.code)).toEqual(["cod", "showroom", "sslcommerz", "bkash", "nagad"]);
    expect(
      rules.every((r) => r.min_order === null && r.max_order === null && !r.districts.length),
    ).toBe(true);
    const bn = applyPaymentRules([cod], rules, cart(10_000_000, "sylhet"), "bn");
    expect(bn).toEqual([
      { ...cod, name: "ক্যাশ অন ডেলিভারি", districts: [], fee_percent: 0, logo: null },
    ]);
  });

  it("keeps a saved order and appends methods the saved list lacks", () => {
    const rules = paymentRules({ methods: [rule("bkash"), rule("cod")] });
    expect(rules.map((r) => r.code)).toEqual(["bkash", "cod", "showroom", "sslcommerz", "nagad"]);
  });

  it("passes each method's fee percent to the page (issue 494)", () => {
    const rules = [rule("bkash", { fee_percent: 1.5 }), rule("cod")];
    expect(
      applyPaymentRules([cod, bkash], rules, cart(1000), "en").map((m) => [m.code, m.fee_percent]),
    ).toEqual([
      ["bkash", 1.5],
      ["cod", 0],
    ]);
  });

  it("passes each method's uploaded logo to the page, null without one (issue 1115)", () => {
    const logo = { url: "https://media.shop.test/bkash.png", width: 120, height: 120 };
    const rules = [rule("bkash", { logo }), rule("cod")];
    expect(
      applyPaymentRules([cod, bkash], rules, cart(1000), "en").map((m) => [m.code, m.logo]),
    ).toEqual([
      ["bkash", logo],
      ["cod", null],
    ]);
  });

  it("judges min/max on the items total without the payment fee line (issue 494)", () => {
    const fee = { metadata: { payment_fee: { code: "bkash", percent: 2 } }, total: 101 };
    const line = { metadata: null, total: 5000 };
    expect(itemsTotalWithoutFee({ item_total: 5101, items: [line, fee] })).toBe(5000);
    expect(itemsTotalWithoutFee({ item_total: 5000, items: [line] })).toBe(5000);
    expect(itemsTotalWithoutFee({})).toBe(0);
    // Max 5 000: the fee does not push the cart over it.
    const r = rule("cod", { max_order: 5000 });
    expect(
      ruleBlocks(r, cart(itemsTotalWithoutFee({ item_total: 5101, items: [line, fee] }))),
    ).toBeNull();
  });

  it("reads the district id from the address city the storefront saves", () => {
    expect(districtIdOf("Dhaka")).toBe("dhaka");
    expect(districtIdOf(" cox's bazar ")).toBe(districtIdOf("Cox's Bazar"));
    expect(districtIdOf("Nowhere")).toBeNull();
    expect(districtIdOf(undefined)).toBeNull();
  });
});
