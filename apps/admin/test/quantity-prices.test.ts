import { describe, expect, it } from "vitest";
import {
  checkRows,
  discountOf,
  guardOf,
  marginFloor,
  otherListNotes,
  ownListNote,
  parseQuantity,
  quantityPricesChanged,
  rowsOf,
  suggestAmounts,
  suggestQuantities,
} from "../src/lib/quantity-prices.ts";

const row = (quantity: string, amount: string) => ({ quantity, amount });

describe("checkRows (issue 2366): the server's rules, per row", () => {
  it("passes rising quantities with falling prices below the price of one piece", () => {
    const out = checkRows([row("5", "18,000"), row("10", "17500")], 18500);
    expect(out.tiers).toEqual([
      { min_quantity: 5, amount: 18000 },
      { min_quantity: 10, amount: 17500 },
    ]);
    expect(out.problems).toEqual([{}, {}]);
  });

  it("no rows is a valid save: it removes them", () => {
    expect(checkRows([], 18500)).toEqual({ problems: [], tiers: [] });
  });

  it("marks quantities below 2, fractions, text and the ones not above the row before", () => {
    const out = checkRows([row("1", "100"), row("2.5", "90"), row("x", "80")], 200);
    expect(out.problems.map((p) => p.quantity)).toEqual(["invalid", "invalid", "invalid"]);
    expect(checkRows([row("10", "100"), row("10", "90")], 200).problems[1]).toEqual({
      quantity: "notRising",
    });
    expect(checkRows([row("10", "100"), row("5", "90")], 200).tiers).toBeNull();
    expect(parseQuantity("100001")).toBeNull();
    expect(parseQuantity("1,000")).toBe(1000);
  });

  it("marks prices that are not whole taka, not below one piece, or not below the row above", () => {
    expect(checkRows([row("5", "0")], 200).problems[0]).toEqual({ amount: "invalid" });
    expect(checkRows([row("5", "12.5")], 200).problems[0]).toEqual({ amount: "invalid" });
    expect(checkRows([row("5", "200")], 200).problems[0]).toEqual({ amount: "notFalling" });
    expect(checkRows([row("5", "150"), row("10", "150")], 200).problems[1]).toEqual({
      amount: "notFalling",
    });
  });

  it("rowsOf turns saved tiers into typed rows", () => {
    expect(rowsOf([{ min_quantity: 5, amount: 18000 }])).toEqual([row("5", "18000")]);
  });
});

describe("suggestions", () => {
  it("quantities: the usual steps above the row before", () => {
    expect(suggestQuantities(null)).toEqual([2, 3, 5]);
    expect(suggestQuantities(5)).toEqual([10, 20, 25]);
    expect(suggestQuantities(5000)).toEqual([]);
  });

  it("prices: 2, 5 and 10 % below, whole tens from ৳1,000, the margin floor instead of less", () => {
    expect(suggestAmounts(18500)).toEqual([18130, 17570, 16650]);
    expect(suggestAmounts(500)).toEqual([490, 475, 450]);
    expect(suggestAmounts(18500, 17000)).toEqual([18130, 17570, 17000]);
    expect(suggestAmounts(18000, 17778)).toEqual([17780]);
    // The floor is not offered when it is not below the price above.
    expect(suggestAmounts(17700, 17778)).toEqual([]);
    expect(suggestAmounts(null)).toEqual([]);
    expect(suggestAmounts(1)).toEqual([]);
  });

  it("discountOf: taka and percent off one piece", () => {
    expect(discountOf(18500, 18000)).toEqual({ taka: 500, pct: 2.7 });
    expect(discountOf(18500, 18500)).toBeNull();
    expect(discountOf(null, 100)).toBeNull();
  });
});

describe("margin guard (cost.view only)", () => {
  it("needs cost and the minimum margin; without them no warning", () => {
    expect(guardOf({ cost_amount: 16000, min_margin_pct: 10 })).toEqual({ cost: 16000, pct: 10 });
    expect(guardOf({})).toBeNull();
    expect(guardOf({ cost_amount: null, min_margin_pct: 10 })).toBeNull();
    expect(marginFloor(null, 100)).toBeNull();
  });

  it("gives the lowest price that keeps the margin when a price is below it", () => {
    const guard = { cost: 16000, pct: 10 };
    expect(marginFloor(guard, 17000)).toBe(17778);
    expect(marginFloor(guard, 18000)).toBeNull();
    expect(marginFloor(guard, null)).toBeNull();
  });
});

describe("quantityPricesChanged: the 'changed meanwhile' check before a save", () => {
  const shown = [{ min_quantity: 5, amount: 18000 }];
  it("compares the tiers only: a new price of one piece is not someone else's change", () => {
    expect(quantityPricesChanged(shown, [{ min_quantity: 5, amount: 18000 }])).toBe(false);
    expect(quantityPricesChanged(shown, [])).toBe(true);
    expect(quantityPricesChanged(shown, [{ min_quantity: 5, amount: 17900 }])).toBe(true);
  });
});

describe("the card's price lists (issue 2442)", () => {
  const list = {
    title: "Bulk pricing",
    state: "on" as "on" | "off" | "ended" | "off_ended",
    starts_at: null as string | null,
    ends_at: null as string | null,
    groups: [] as string[],
    limited: false,
  };
  const ends_at = "2027-01-31T17:59:00.000Z";
  const data = { enabled: true, amount: 100, tiers: [] };
  const own = (more: Partial<typeof list>) => ownListNote({ ...data, list: { ...list, ...more } });

  it("its own list: nothing when everyone pays its prices without an end", () => {
    expect(ownListNote(data)).toBeNull();
    expect(ownListNote({ ...data, list: null })).toBeNull();
    expect(own({})).toBeNull();
  });

  it("its own list switched off, ended, or limited", () => {
    expect(own({ state: "off" })).toMatchObject({
      paid: false,
      text: expect.stringContaining("“Bulk pricing”, is switched off"),
    });
    expect(own({ state: "ended", ends_at })).toMatchObject({
      paid: false,
      text: expect.stringContaining("ended on 31 Jan 2027, 23:59"),
    });
    expect(own({ state: "off_ended", ends_at })).toMatchObject({
      paid: false,
      text: expect.stringContaining("is switched off, and it ended on 31 Jan 2027, 23:59."),
    });
    expect(own({ groups: ["Dealers"], ends_at })).toEqual({
      paid: true,
      text: "The prices in this card are in the price list “Bulk pricing”: only for the customer group Dealers, until 31 Jan 2027, 23:59.",
    });
  });

  it("the other lists: which, for whom, from and until when", () => {
    const notes = otherListNotes({
      ...data,
      other_lists: [
        { ...list, title: "Spring", starts_at: "2027-01-05T04:00:00.000Z", ends_at },
        { ...list, title: "Trade", groups: ["Dealers", "Fitters"] },
        { ...list, title: "Region", limited: true },
      ],
    });
    expect(notes.map((n) => n.match(/“.*?\)/)![0])).toEqual([
      "“Spring” (for every customer, from 5 Jan 2027, 10:00 until 31 Jan 2027, 23:59)",
      "“Trade” (only for the customer groups Dealers, Fitters, no end date)",
      "“Region” (only for some customers or one region, no end date)",
    ]);
    expect(otherListNotes(data)).toEqual([]);
  });
});
