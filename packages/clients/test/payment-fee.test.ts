import { describe, expect, it } from "vitest";
import { isPaymentFeeLine, paymentFee, withoutPaymentFee } from "../src/payment-fee.ts";
import { defaultPayments, paymentRules, paymentsSettingsSchema } from "../src/settings.ts";

describe("online-payment fee (issue 494)", () => {
  it("is ceil(base × percent / 100) in whole taka", () => {
    expect(paymentFee(1000, 2)).toBe(20);
    expect(paymentFee(1001, 2)).toBe(21); // 20.02 rounds up
    expect(paymentFee(5120, 1.5)).toBe(77); // 76.8
    expect(paymentFee(999, 0.01)).toBe(1); // 0.0999: any fee is at least 1 taka
    expect(paymentFee(100, 1.1)).toBe(2); // 1.1 exactly would be 1.1000000000000001 in floats
    expect(paymentFee(300, 1.1)).toBe(4); // 3.3: never 4 from a float error the other way
    expect(paymentFee(1000, 1.15)).toBe(12); // 11.5
    expect(paymentFee(2000, 1.15)).toBe(23); // exactly 23, not 24
  });

  it("is 0 for no fee, no base or nonsense", () => {
    expect(paymentFee(5000, 0)).toBe(0);
    expect(paymentFee(0, 2)).toBe(0);
    expect(paymentFee(-10, 2)).toBe(0);
    expect(paymentFee(Number.NaN, 2)).toBe(0);
    expect(paymentFee(1000, Number.NaN)).toBe(0);
  });

  it("at the maximum (10 %) on a large order", () => {
    expect(paymentFee(500_000, 10)).toBe(50_000);
    expect(paymentFee(99_999_999.99, 10)).toBe(10_000_000);
  });

  it("base = items + delivery, with free delivery decided on the items before the fee", () => {
    // Free over 10 000: items 9 900 pay 120 delivery; the 2 % fee is on 10 020 and does not
    // make the delivery free, although items + fee would pass 10 000.
    const freeOver = 10_000;
    const items = 9_900;
    const delivery = items >= freeOver ? 0 : 120;
    const fee = paymentFee(items + delivery, 2);
    expect(fee).toBe(201);
    expect(delivery).toBe(120);
    expect(items + delivery + fee).toBe(10_221);
  });

  it("finds and splits off the fee line", () => {
    const lines = [
      { id: "a", total: 5000, metadata: null },
      { id: "fee", total: 101, metadata: { payment_fee: { code: "bkash", percent: 2 } } },
      { id: "b", unit_price: 50, quantity: 2, metadata: { sale_unit: "piece" } },
    ];
    expect(lines.map(isPaymentFeeLine)).toEqual([false, true, false]);
    const split = withoutPaymentFee(lines);
    expect(split.items.map((l) => l.id)).toEqual(["a", "b"]);
    expect(split.fee).toBe(101);
    expect(split.percent).toBe(2);
    expect(withoutPaymentFee(undefined)).toEqual({ items: [], fee: 0, percent: 0 });
  });
});

describe("Admin → Payments fee percent (issue 494)", () => {
  const withFee = (code: string, fee_percent: unknown) => ({
    methods: defaultPayments().methods.map((m) => (m.code === code ? { ...m, fee_percent } : m)),
  });
  const ok = (v: unknown) => paymentsSettingsSchema.safeParse(v).success;

  it("defaults to 0 on every method", () => {
    expect(defaultPayments().methods.every((m) => m.fee_percent === 0)).toBe(true);
  });

  it("takes 0 to 10 with at most 2 decimals on an online method", () => {
    for (const v of [0, 0.5, 1.75, 2, 10]) expect(ok(withFee("bkash", v))).toBe(true);
    for (const v of [-0.01, 10.01, 1.234, "2", null])
      expect(ok(withFee("sslcommerz", v))).toBe(false);
  });

  it("refuses a fee on cash on delivery or pay at showroom", () => {
    expect(ok(withFee("cod", 1))).toBe(false);
    expect(ok(withFee("showroom", 0.5))).toBe(false);
    expect(ok(withFee("cod", 0))).toBe(true);
  });

  it("reads rules saved before the fee existed as no fee", () => {
    const old = {
      methods: defaultPayments().methods.map((m) => {
        const copy: Partial<typeof m> = { ...m };
        delete copy.fee_percent;
        return copy;
      }),
    } as unknown as Parameters<typeof paymentRules>[0];
    expect(paymentsSettingsSchema.parse(old).methods.every((m) => m.fee_percent === 0)).toBe(true);
    expect(paymentRules(old).every((m) => m.fee_percent === 0)).toBe(true);
  });

  it("never charges a stored fee on a method paid later", () => {
    const tampered = withFee("cod", 5) as Parameters<typeof paymentRules>[0];
    expect(paymentRules(tampered).find((m) => m.code === "cod")?.fee_percent).toBe(0);
  });
});
