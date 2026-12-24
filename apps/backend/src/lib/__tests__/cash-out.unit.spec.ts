import { amountToRecord, cashOut, openAmount } from "../cash-out";
import { cashMayBeOut, type FulfilmentRow } from "../courier-api/booking";

const pay = (amount: number, cash_out?: number, ...captures: number[]) => ({
  amount,
  captures: captures.map((amount) => ({ amount })),
  payment_session: { metadata: cash_out === undefined ? null : { cash_out } },
});

describe("cash out with a parcel (issue 1845)", () => {
  it("records the whole payment when the order did not change while a parcel was out", () => {
    expect(cashOut(pay(10080))).toBeNull();
    expect(amountToRecord(pay(10080))).toBe(10080);
    expect(amountToRecord(pay(10080, undefined, 1000))).toBe(9080);
  });

  it("records what was collected first, then the rest", () => {
    expect(amountToRecord(pay(15080, 10080))).toBe(10080);
    expect(cashOut(pay(15080, 10080, 10080))).toBe(0);
    expect(amountToRecord(pay(15080, 10080, 10080))).toBe(5000);
    expect(openAmount(pay(15080, 10080, 10080))).toBe(5000);
    expect(amountToRecord(pay(5000, 0))).toBe(5000);
  });
});

describe("cashMayBeOut", () => {
  const T = "2026-12-24T04:00:00.000Z";
  const parcel = (over: Partial<FulfilmentRow>): FulfilmentRow => ({
    id: "ful_1",
    created_at: T,
    ...over,
  });
  const booking = (status: string, over = {}) => ({
    courier_booking: { courier: "pathao", consignment_id: "C1", status, booked_at: T, ...over },
  });
  it.each([
    ["packed only", {}, false],
    ["shipped", { shipped_at: T }, true],
    ["shipped with nothing to collect", { shipped_at: T, metadata: { cod_amount: 0 } }, false],
    ["pickup handed over", { delivered_at: T }, true],
    ["booked, not marked shipped", { metadata: booking("booked") }, true],
    [
      "booking without an answer",
      { metadata: { courier_booking_pending: { reference: "1", at: T } } },
      true,
    ],
    ["on its way back", { shipped_at: T, metadata: booking("returning") }, false],
    ["test booking", { shipped_at: T, metadata: booking("booked", { sandbox: true }) }, false],
    ["cancelled here, still at the courier", { canceled_at: T, metadata: booking("booked") }, true],
    ["cancelled", { canceled_at: T }, false],
  ] as [string, Partial<FulfilmentRow>, boolean][])("%s", (_name, over, out) => {
    expect(cashMayBeOut([parcel(over)])).toBe(out);
  });
});
