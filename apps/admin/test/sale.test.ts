import { describe, expect, it } from "vitest";
import {
  amountFromPercent,
  editorOf,
  editorStep,
  endPath,
  errorField,
  expectedOf,
  formatWhen,
  formDirty,
  formOf,
  fromDhakaInput,
  parsePercent,
  percentFromAmount,
  saleBody,
  saleNow,
  shownValue,
  switched,
  toDhakaInput,
  typed,
  type Editor,
  type EditorEvent,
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
  updated_at: "2027-01-10T05:00:00.000Z",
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
  typed: null,
  amount: "4500",
  percent: "",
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

  it("builds the body (the price shown, also for a percent) or names what is wrong", () => {
    expect(saleBody(form(), 5000, NOW)).toEqual({
      amount: 4500,
      body: {
        sale_amount: 4500,
        starts_at: "2027-01-10T10:00",
        ends_at: "2027-01-12T18:00",
        flash: null,
      },
    });
    const pct = typed(form({ by: "percent", flash: true, quantity: "5" }), "20");
    expect(saleBody(pct, 5000, NOW)).toEqual({
      amount: 4000,
      body: {
        sale_amount: 4000,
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
    const err = (f: Partial<SaleForm>, withReason = false) =>
      saleBody(form(f), 5000, NOW, withReason);
    expect(err({ amount: "" })).toEqual({ error: "price" });
    expect(err({ amount: "5000" })).toEqual({ error: "above" });
    expect(err({ amount: "4,500" })).toMatchObject({ amount: 4500 });
    expect(err({ typed: "percent", percent: "95" })).toEqual({ error: "percent" });
    expect(err({ starts: "" })).toEqual({ error: "dates" });
    expect(err({ ends: "2027-01-10T09:00" })).toEqual({ error: "order" });
    expect(err({ starts: "2027-01-01T10:00", ends: "2027-01-02T10:00" })).toEqual({
      error: "past",
    });
    expect(err({ flash: true, quantity: "0" })).toEqual({ error: "quantity" });
    // H: the reason is checked at its field, 3 to 500 characters.
    expect(err({ reason: "ok" }, true)).toEqual({ error: "reason" });
    expect(err({ reason: "x".repeat(501) }, true)).toEqual({ error: "reason" });
    expect(
      ["price", "dates", "past", "quantity", "reason"].map((e) => errorField(e as never)),
    ).toEqual(["price", "starts", "ends", "quantity", "reason"]);
  });

  it("E, I: ৳ → % → ৳ keeps what was typed; the other half follows the price now", () => {
    let f = typed(form({ amount: "" }), "18000");
    f = switched(f, "percent");
    expect(shownValue(f, 18_550)).toBe("3");
    // I: the switch alone is no change.
    expect(formDirty(f, typed(form({ amount: "" }), "18000"), 18_550)).toBe(false);
    f = switched(f, "amount");
    expect(shownValue(f, 18_550)).toBe("18000");
    expect(saleBody(f, 18_550, NOW)).toMatchObject({ amount: 18000 });
    // A saved sale switched to % and back, nothing typed: unchanged.
    const saved = formOf(sale({ sales: [own({})] }));
    expect(shownValue(switched(saved, "percent"), 5000)).toBe("10");
    expect(formDirty(switched(saved, "percent"), saved, 5000)).toBe(false);
    expect(shownValue(switched(switched(saved, "percent"), "amount"), 5000)).toBe("4500");
  });

  it("1: what the field shows is what Save sends, also after the cash price changed", () => {
    // 20% typed at ৳18,500, then ৳ shown: 14800.
    const f = switched(typed(switched(form({ amount: "" }), "percent"), "20"), "amount");
    expect(shownValue(f, 18_500)).toBe("14800");
    expect(typedAmount20(f, 18_500)).toBe(14_800);
    // A cash price of ৳20,000 is saved: the field and the save both say 16000.
    expect(shownValue(f, 20_000)).toBe("16000");
    expect(typedAmount20(f, 20_000)).toBe(16_000);
  });

  it("7: the price field's error follows the tab shown (95% typed, ৳ shown)", () => {
    const f = switched(typed(switched(form({ amount: "" }), "percent"), "95"), "amount");
    expect(shownValue(f, 5000)).toBe("");
    expect(saleBody(f, 5000, NOW)).toEqual({ error: "percent" });
  });

  it("5: after a save, a reason typed during it stays; the one sent goes", () => {
    const mine = sale({ sales: [own({})] });
    const answer = sale({ sales: [own({ amount: 3000, updated_at: "2027-01-10T07:00:00.000Z" })] });
    const sent = { ...typed(formOf(mine), "3000"), reason: "Clearance" };
    let e = editorStep(editorOf(mine), { type: "input", form: sent }, 5000);
    e = editorStep(e, { type: "input", form: { ...sent, reason: "Clearance, old stock" } }, 5000);
    e = editorStep(e, { type: "saved", sale: answer, sent }, 5000);
    expect(e.form.reason).toBe("Clearance, old stock");
  });

  it("fills from the open sale; a reason alone is no change (G)", () => {
    const s = sale({ sales: [own({ flash: { quantity: 5, sold_out: false } })] });
    const saved = formOf(s);
    expect(saved).toEqual(form({ flash: true, quantity: "5" }));
    expect(formDirty(saved, saved, 5000)).toBe(false);
    expect(formDirty({ ...saved, reason: "Clearance" }, saved, 5000)).toBe(false);
    expect(formDirty(typed(saved, "4400"), saved, 5000)).toBe(true);
    expect(formDirty({ ...saved, quantity: "6" }, saved, 5000)).toBe(true);
    expect(formOf(sale())).toEqual(form({ amount: "", starts: "", ends: "" }));
  });

  it("expected and the end query name the open sale", () => {
    const s = sale({ sales: [own({})] });
    expect(expectedOf(s)).toEqual({
      price_list_id: "plist_1",
      updated_at: "2027-01-10T05:00:00.000Z",
    });
    expect(expectedOf(sale())).toEqual({ price_list_id: null, updated_at: null });
    expect(endPath("variant_1", expectedOf(s))).toBe(
      "/admin/variants/variant_1/sale?price_list_id=plist_1&updated_at=2027-01-10T05%3A00%3A00.000Z",
    );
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

const typedAmount20 = (f: SaleForm, paid: number) =>
  (
    saleBody({ ...f, starts: "2099-01-01T10:00", ends: "2099-01-02T10:00" }, paid) as {
      amount: number;
    }
  ).amount;

describe("the Sale card's editor (review of PR 2412)", () => {
  const step = (e: Editor, ev: EditorEvent, paid = 5000) => editorStep(e, ev, paid);
  const mine = sale({ sales: [own({})] });
  const theirs = sale({
    sales: [own({ amount: 4400, updated_at: "2027-01-10T06:00:00.000Z" })],
  });

  it("A: a read does not move `expected` under unsaved input; it says changed meanwhile", () => {
    let e = editorOf(mine);
    e = step(e, { type: "input", form: { ...e.form, ends: "2027-01-13T18:00" } });
    // Someone else changed the sale; a cash save made the card read it again.
    e = step(e, { type: "read", sale: theirs });
    expect(e.expected).toEqual(expectedOf(mine));
    expect(e.changed).toBe(true);
    expect(e.form.ends).toBe("2027-01-13T18:00");
    expect(e.form.amount).toBe("4500");
    // An untouched form follows the read, and so does `expected`.
    const clean = step(editorOf(mine), { type: "read", sale: theirs });
    expect(clean).toEqual(editorOf(theirs));
    // A read of the same sale (a new price customers pay) changes nothing.
    const same = step(e, { type: "read", sale: { ...mine, paid_amount: 6000 } });
    expect(same).toBe(e);
  });

  it("B: only this card's own answer refills; typing during the save is kept", () => {
    let e = editorOf(mine);
    const sent = typed(e.form, "4300");
    e = step(e, { type: "input", form: sent });
    // Typed again while the save ran.
    e = step(e, { type: "input", form: typed(sent, "4200") });
    const answer = sale({ sales: [own({ amount: 4300, updated_at: "2027-01-10T07:00:00.000Z" })] });
    e = step(e, { type: "saved", sale: answer, sent });
    expect(e.form.amount).toBe("4200");
    expect(e.base.amount).toBe("4300");
    expect(e.expected.updated_at).toBe("2027-01-10T07:00:00.000Z");
    expect(formDirty(e.form, e.base, 5000)).toBe(true);
    // Nothing typed since: the form is what was saved.
    const done = step(step(editorOf(mine), { type: "input", form: sent }), {
      type: "saved",
      sale: answer,
      sent,
    });
    expect(done).toEqual(editorOf(answer));
  });

  it("G: an Owner's save with a reason leaves the card clean, with no reason left", () => {
    let e = editorOf(mine);
    const sent = { ...typed(e.form, "3000"), reason: "Clearance" };
    e = step(e, { type: "input", form: sent });
    const answer = sale({ sales: [own({ amount: 3000, updated_at: "2027-01-10T07:00:00.000Z" })] });
    e = step(e, { type: "saved", sale: answer, sent });
    expect(formDirty(e.form, e.base, 5000)).toBe(false);
    expect(e.form.reason).toBe("");
  });

  it("D: Load again fills anew only with an answer", () => {
    let e = editorOf(mine);
    e = step(e, { type: "input", form: typed(e.form, "4300") });
    e = step(e, { type: "read", sale: theirs });
    expect(e.changed).toBe(true);
    e = step(e, { type: "filled", sale: theirs });
    expect(e).toEqual(editorOf(theirs));
  });
});
