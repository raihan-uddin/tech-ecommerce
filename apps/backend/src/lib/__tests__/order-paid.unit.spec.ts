import { paidState } from "../order-paid";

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

  it("the shop holds nothing: never paid", () => {
    const s = paidState("refunded", -5000, { held: 0, credited: 0 });
    expect([s.paid, s.paid_too_much, s.all_refunded]).toEqual([false, 0, true]);
  });
});
