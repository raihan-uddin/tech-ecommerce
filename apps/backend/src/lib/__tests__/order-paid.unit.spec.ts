import { moneyOf, paidState } from "../order-paid";

describe("paid or not, by what is left to pay (issue 2522)", () => {
  const state = (status: string, balance: number) => {
    const s = paidState(status, balance);
    return [s.payment_status, s.paid, s.paid_too_much];
  };

  it("nothing left: paid, also when Medusa counts a collection that is not full", () => {
    expect(state("partially_captured", 0)).toEqual(["captured", true, 0]);
    expect(state("captured", 0)).toEqual(["captured", true, 0]);
    // Less than a paisa is rounding.
    expect(state("partially_captured", 0.001)).toEqual(["captured", true, 0]);
    expect(state("partially_captured", -0.001)).toEqual(["captured", true, 0]);
  });

  it("something left: not paid, also after a refund of an advance", () => {
    expect(state("partially_captured", 0.5)).toEqual(["partially_captured", false, 0]);
    expect(state("partially_refunded", 9080)).toEqual(["partially_refunded", false, 0]);
    expect(state("refunded", 9080)).toEqual(["refunded", false, 0]);
  });

  it("Medusa's captured is kept when its balance misses money", () => {
    expect(state("captured", 500)).toEqual(["captured", true, 0]);
  });

  it("too much came in: the amount, and Medusa's status as it was", () => {
    expect(state("partially_captured", -920)).toEqual(["partially_captured", true, 920]);
    expect(state("captured", -5000)).toEqual(["captured", true, 5000]);
  });

  const some = (balance: number, held: number, credited: number) => {
    const s = paidState("partially_refunded", balance, { held, credited });
    return [s.paid, s.paid_too_much];
  };
  it("a refund's credit line is not too much, and never more than the shop holds", () => {
    expect(some(-5000, 5080, 5000)).toEqual([true, 0]);
    expect(some(-5000, 8080, 2000)).toEqual([true, 3000]);
    expect(some(-5000, 10080, 0)).toEqual([true, 5000]);
    expect(some(-5000, 300, 0)).toEqual([true, 300]);
    expect(some(0, 5080, 5000)).toEqual([true, 0]);
  });

  it("what the shop holds is rounded: three part refunds of 5,080 leave nothing", () => {
    const amounts = (list: number[]) => list.map((amount) => ({ amount }));
    const payments = [
      { captures: amounts([5080]), refunds: amounts([2356.63, 2475.93, 247.44]), captured_at: "x" },
    ];
    expect(moneyOf({ payment_collections: [{ payments }] })).toMatchObject({
      held: 0,
      open: false,
    });
  });

  it("only what refunds took off counts as a refund's credit, whatever the reason is called", () => {
    const payments = [{ captures: [{ amount: 10080 }], refunds: [{ amount: 9000 }] }];
    const credited = (...lines: [number, string, string][]) =>
      moneyOf({
        payment_collections: [{ payments }],
        returns: [{ id: "return_1" }] as never,
        credit_lines: lines.map(([amount, reference, reference_id]) => ({
          amount,
          reference,
          reference_id,
        })),
      }).credited;
    expect(credited([5000, "payment_collection", "pay_col_1"])).toBe(5000);
    expect(credited([5000, "Faulty product", "faulty"])).toBe(5000);
    // Reasons with the names of our own lines.
    expect(credited([5000, "return", "return"], [100, "return_arrived", "return_arrived"])).toBe(
      5100,
    );
    expect(credited([50, "delivery_given_up", "given_up"])).toBe(50);
    // Our own lines, and the store credit of Medusa's refund form.
    expect(credited([5000, "return", "return_1"], [-5000, "return_arrived", "return_1"])).toBe(0);
    expect(credited([80, "delivery_given_up", "user_1"], [80, "delivery_given_up", ""])).toBe(0);
    expect(credited([5000, "payment_collection", "x"], [-3000, "refund", "ref_1"])).toBe(5000);
    // Never more than what was refunded.
    expect(credited([9500, "goodwill", "x"])).toBe(9000);
  });

  it("the shop holds nothing: never paid", () => {
    const s = paidState("refunded", -5000, { held: 0, credited: 0 });
    expect([s.paid, s.paid_too_much, s.all_refunded]).toEqual([false, 0, true]);
  });
});
