import { describe, expect, it } from "vitest";
import {
  amountFromPercent,
  endPath,
  errorField,
  expectedOf,
  sameForm,
  typed,
  formatWhen,
  formDirty,
  formOf,
  fromDhakaInput,
  parsePercent,
  percentFromAmount,
  saleBody,
  saleNow,
  toDhakaInput,
  type Sale,
  type SaleForm,
} from "../src/lib/sale.ts";

const sale = (over: Partial<Sale> = {}): Sale => ({
  variant_id: "variant_1",
  paid_amount: 5000,
  call_for_price: false,
  sales: [],
  other_sales: [],
  ...over,
});
const own = (over: object) => ({
  price_list_id: "plist_1",
  state: "current" as const,
  starts_at: "2027-01-10T04:00:00.000Z",
  ends_at: "2027-01-12T12:00:00.000Z",
  amount: 4500,
  percent: 10,
  flash: null,
  ...over,
});
const form = (over: Partial<SaleForm> = {}): SaleForm => ({
  by: "amount",
  amount: "4500",
  percent: "10",
  starts: "2027-01-10T10:00",
  ends: "2027-01-12T18:00",
  flash: false,
  quantity: "",
  reason: "",
  ...over,
});
const NOW = new Date("2027-01-11T00:00:00Z");

describe("sale card helpers (issue 2390)", () => {
  it("Dhaka date-times both ways", () => {
    expect(toDhakaInput("2027-01-12T12:00:00.000Z")).toBe("2027-01-12T18:00");
    expect(toDhakaInput(null)).toBe("");
    expect(fromDhakaInput("2027-01-12T18:00")?.toISOString()).toBe("2027-01-12T12:00:00.000Z");
    expect(fromDhakaInput("2027-01-12")).toBeNull();
    expect(formatWhen("2027-01-12T12:00:00.000Z", NOW)).toBe("12 Jan, 6:00 pm");
    expect(formatWhen("2028-01-12T12:00:00.000Z", NOW)).toBe("12 Jan 2028, 6:00 pm");
  });

  it("percent and price, as the server works them out", () => {
    expect(amountFromPercent(5000, 10)).toBe(4500);
    expect(amountFromPercent(2999, 15)).toBe(2549);
    expect(percentFromAmount(5000, 4600)).toBe(8);
    expect(parsePercent("12%")).toBe(12);
    for (const bad of ["0", "91", "12.5", "abc"]) expect(parsePercent(bad)).toBe("invalid");
    expect(parsePercent(" ")).toBeNull();
  });

  it("builds the body or names what is wrong", () => {
    expect(saleBody(form(), 5000, NOW)).toEqual({
      amount: 4500,
      body: {
        sale_amount: 4500,
        starts_at: "2027-01-10T10:00",
        ends_at: "2027-01-12T18:00",
        flash: null,
      },
    });
    expect(
      saleBody(form({ by: "percent", percent: "20", flash: true, quantity: "5" }), 5000, NOW),
    ).toEqual({
      amount: 4000,
      body: {
        percent: 20,
        starts_at: "2027-01-10T10:00",
        ends_at: "2027-01-12T18:00",
        flash: { quantity: 5 },
      },
    });
    expect(saleBody(form({ reason: " Clearance " }), 5000, NOW, true)).toMatchObject({
      body: { below_margin_reason: "Clearance" },
    });
    // A hidden reason field is never sent.
    expect(
      (saleBody(form({ reason: "Clearance" }), 5000, NOW) as { body: object }).body,
    ).not.toHaveProperty("below_margin_reason");
    const err = (f: Partial<SaleForm>) => saleBody(form(f), 5000, NOW);
    expect(err({ amount: "" })).toEqual({ error: "price" });
    expect(err({ amount: "5000" })).toEqual({ error: "above" });
    expect(err({ amount: "4,500" })).toMatchObject({ amount: 4500 });
    expect(err({ by: "percent", percent: "95" })).toEqual({ error: "percent" });
    expect(err({ starts: "" })).toEqual({ error: "dates" });
    expect(err({ ends: "2027-01-10T09:00" })).toEqual({ error: "order" });
    expect(err({ starts: "2027-01-01T10:00", ends: "2027-01-02T10:00" })).toEqual({
      error: "past",
    });
    expect(err({ flash: true, quantity: "0" })).toEqual({ error: "quantity" });
    expect(["price", "dates", "past", "quantity"].map((e) => errorField(e as never))).toEqual([
      "price",
      "starts",
      "ends",
      "quantity",
    ]);
  });

  it("switching ৳ → % → ৳ keeps the price typed (review of PR 2412)", () => {
    let f = typed(form({ amount: "", percent: "" }), "18000", 18_550);
    expect(f).toMatchObject({ amount: "18000", percent: "3" });
    f = { ...f, by: "percent" };
    f = { ...f, by: "amount" };
    expect(f.amount).toBe("18000");
    expect(saleBody(f, 18_550, NOW)).toMatchObject({ amount: 18000 });
    // Typing a percent fills the price it gives.
    expect(typed({ ...f, by: "percent" }, "10", 5000)).toMatchObject({ amount: "4500" });
  });

  it("expected and the end query name the open sale the editor shows", () => {
    const s = sale({ sales: [own({ updated_at: "2027-01-10T05:00:00.000Z" })] });
    expect(expectedOf(s)).toEqual({
      price_list_id: "plist_1",
      updated_at: "2027-01-10T05:00:00.000Z",
    });
    expect(expectedOf(sale())).toEqual({ price_list_id: null, updated_at: null });
    expect(endPath("variant_1", s)).toBe(
      "/admin/variants/variant_1/sale?price_list_id=plist_1&updated_at=2027-01-10T05%3A00%3A00.000Z",
    );
    expect(sameForm(form(), form({ by: "percent" }), 5000)).toBe(true);
    expect(sameForm(form(), form({ amount: "4400" }), 5000)).toBe(false);
  });

  it("fills from the open sale; switching ৳ and % with the same price is no change", () => {
    const s = sale({ sales: [own({ flash: { quantity: 5, sold_out: false } })] });
    const saved = formOf(s);
    expect(saved).toEqual(form({ flash: true, quantity: "5" }));
    expect(formDirty(saved, saved, 5000)).toBe(false);
    expect(formDirty({ ...saved, by: "percent" }, saved, 5000)).toBe(false);
    expect(formDirty({ ...saved, amount: "4400" }, saved, 5000)).toBe(true);
    expect(formDirty({ ...saved, quantity: "6" }, saved, 5000)).toBe(true);
    expect(formOf(sale())).toEqual(form({ amount: "", percent: "", starts: "", ends: "" }));
  });

  it("the sale customers get now is the lowest current one, a campaign's too", () => {
    expect(saleNow(sale())).toBeNull();
    const campaign = { ...own({ price_list_id: "plist_c", amount: 4200 }), title: "Winter" };
    delete (campaign as { flash?: unknown }).flash;
    expect(saleNow(sale({ sales: [own({})], other_sales: [campaign] }))?.price_list_id).toBe(
      "plist_c",
    );
    expect(saleNow(sale({ sales: [own({ state: "upcoming" })] }))).toBeNull();
    // A sold-out flash deal, or a sale no longer below the price, is not what customers pay.
    expect(saleNow(sale({ sales: [own({ flash: { quantity: 3, sold_out: true } })] }))).toBeNull();
    expect(saleNow(sale({ paid_amount: 4500, sales: [own({})] }))).toBeNull();
  });
});
