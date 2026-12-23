import { isCalendarDay, shopToday, withExpectedDates } from "../expected-restock";
import type { ProductStock } from "../stock-state";

type Row = { variant_id: string; expected_date: string };

function container(rows: Row[]) {
  const listExpectedRestocks = jest.fn(
    async (f: { variant_id: string[]; status: string; expected_date: { $gte: string } }) =>
      rows.filter(
        (r) => f.variant_id.includes(r.variant_id) && r.expected_date >= f.expected_date.$gte,
      ),
  );
  return { scope: { resolve: () => ({ listExpectedRestocks }) } as never, listExpectedRestocks };
}

const out = (...variants: string[]): ProductStock => ({
  stock_state: "out",
  variants: Object.fromEntries(variants.map((v) => [v, { stock_state: "out" as const }])),
});

describe("expected restock dates (issue 319)", () => {
  it("the shop's day is Asia/Dhaka's", () => {
    expect(shopToday(new Date("2026-12-24T17:59:00Z"))).toBe("2026-12-24");
    expect(shopToday(new Date("2026-12-24T18:00:00Z"))).toBe("2026-12-25");
  });

  it("calendar days only", () => {
    expect(isCalendarDay("2027-01-05")).toBe(true);
    expect(isCalendarDay("2027-02-30")).toBe(false);
    expect(isCalendarDay("2027-1-5")).toBe(false);
    expect(isCalendarDay("05/01/2027")).toBe(false);
  });

  it("nothing sold out: no lookup, states unchanged", async () => {
    const { scope, listExpectedRestocks } = container([]);
    const states: Record<string, ProductStock> = {
      p: { stock_state: "in", variants: { v: { stock_state: "in" } } },
    };
    expect(await withExpectedDates(scope, states)).toBe(states);
    expect(listExpectedRestocks).not.toHaveBeenCalled();
  });

  it("only open records still to come are asked for; the earliest date wins", async () => {
    const { scope, listExpectedRestocks } = container([
      { variant_id: "v1", expected_date: "2099-03-01" },
      { variant_id: "v1", expected_date: "2099-02-01" },
      { variant_id: "v1", expected_date: "2000-01-01" }, // passed
      { variant_id: "v2", expected_date: "2099-01-15" },
    ]);
    const states = await withExpectedDates(scope, { p: out("v1", "v2", "v3"), q: out("v4") });
    expect(listExpectedRestocks.mock.calls[0]![0]).toMatchObject({
      status: "open",
      expected_date: { $gte: shopToday() },
    });
    expect(states).toEqual({
      p: {
        stock_state: "out",
        expected_date: "2099-01-15",
        variants: {
          v1: { stock_state: "out", expected_date: "2099-02-01" },
          v2: { stock_state: "out", expected_date: "2099-01-15" },
          v3: { stock_state: "out" },
        },
      },
      q: out("v4"),
    });
  });

  it("a product with another variant in stock is not expected; its sold-out variant is", async () => {
    const { scope } = container([{ variant_id: "v1", expected_date: "2099-02-01" }]);
    const states = await withExpectedDates(scope, {
      p: {
        stock_state: "low",
        low_stock_qty: 2,
        variants: { v1: { stock_state: "out" }, v2: { stock_state: "low", low_stock_qty: 2 } },
      },
    });
    expect(states.p).toEqual({
      stock_state: "low",
      low_stock_qty: 2,
      variants: {
        v1: { stock_state: "out", expected_date: "2099-02-01" },
        v2: { stock_state: "low", low_stock_qty: 2 },
      },
    });
  });
});
