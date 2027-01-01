import { cashOut, cashOutOf, nextToRecord } from "../cash-out";
import { cashMayBeOut, type FulfilmentRow } from "../courier-api/booking";

describe("cash out with a parcel (issue 1845)", () => {
  const T = "2026-12-24T04:00:00.000Z";
  const sent = (id: string, cod: number | null, over: Partial<FulfilmentRow> = {}) => ({
    id,
    created_at: T,
    shipped_at: T,
    metadata: cod === null ? {} : { cod_amount: cod },
    ...over,
  });
  const order = (...fulfillments: FulfilmentRow[]) => ({ fulfillments });
  /** `amount` is open, and 10,080 of it was saved when the parcels of `then` were out. */
  const pay = (amount: number, then: ReturnType<typeof order> | null, ...captures: number[]) => ({
    amount,
    captures: captures.map((amount) => ({ amount })),
    payment_session: { metadata: then && { ...cashOutOf(then, 10080) } },
  });
  const one = order(sent("ful_1", 10080));

  it("nothing was saved: all that is open, less what was recorded", () => {
    expect(cashOut(one, pay(10080, null))).toBeNull();
    expect(nextToRecord(one, pay(10080, null, 1000))).toEqual({ kind: "all", amount: 9080 });
  });

  it("the total went up: what was collected first, then the rest", () => {
    expect(cashOut(one, pay(15080, one))).toBe(10080);
    expect(nextToRecord(one, pay(15080, one))).toEqual({ kind: "first", amount: 10080 });
    expect(cashOut(one, pay(15080, one, 10080))).toBe(0);
    expect(nextToRecord(one, pay(15080, one, 10080))).toEqual({ kind: "rest", amount: 5000 });
  });

  it("another parcel left later: not known any more; its delivery ends the first amount", () => {
    const way = order(sent("ful_1", 10080, { delivered_at: T }), sent("ful_2", null));
    expect(cashOut(way, pay(15080, one))).toBeNull();
    expect(nextToRecord(way, pay(15080, one))).toEqual({ kind: "first", amount: 10080 });
    // Not "collect the rest from the customer": the second parcel may do that.
    expect(nextToRecord(way, pay(15080, one, 10080))).toEqual({ kind: "all", amount: 5000 });
    const both = order(...way.fulfillments.map((f) => ({ ...f, delivered_at: T })));
    expect(nextToRecord(both, pay(15080, one))).toEqual({ kind: "all", amount: 15080 });
    // One that collects nothing changes nothing.
    const free = order(one.fulfillments[0]!, sent("ful_2", 0, { delivered_at: T }));
    expect(cashOut(free, pay(15080, one))).toBe(10080);
  });

  it("its parcel was cancelled, comes back or was sent again: the saved amount does not count", () => {
    const booking = (status: string) => ({
      courier_booking: { courier: "pathao", consignment_id: "C1", status, booked_at: T },
    });
    for (const now of [
      order(sent("ful_1", 10080, { canceled_at: T }), sent("ful_2", 15080, { delivered_at: T })),
      order(sent("ful_1", 15080, { delivered_at: T })),
      order(sent("ful_1", 10080, { metadata: { cod_amount: 10080, ...booking("returning") } })),
    ]) {
      expect(cashOut(now, pay(15080, one))).toBeNull();
      expect(nextToRecord(now, pay(15080, one))).toEqual({ kind: "all", amount: 15080 });
    }
  });

  it("booked with 0, cancelled, booked again without an answer: it may be out with cash (issue 1925)", () => {
    const again = (over: Partial<FulfilmentRow> = {}) =>
      sent("ful_1", 0, {
        shipped_at: null,
        metadata: {
          cod_amount: 0,
          courier_booking: {
            courier: "pathao",
            consignment_id: "C1",
            status: "cancelled",
            status_at: T,
          },
          courier_booking_pending: { courier: "pathao", reference: "42", at: T },
        },
        ...over,
      });
    expect(cashMayBeOut(order(again()))).toBe(true);
    expect(cashMayBeOut(order(again({ canceled_at: T })))).toBe(true);
    // The answer comes, with the amount of now: it is the same cash.
    const answered = order(
      sent("ful_1", 10080, {
        metadata: {
          cod_amount: 10080,
          courier_booking: { courier: "pathao", consignment_id: "C2", status: "packed" },
        },
      }),
    );
    expect(cashOut(answered, pay(15080, order(again())))).toBe(10080);
  });

  it("the booking was cancelled before the parcel left by hand: it says nothing about its cash", () => {
    const S = "2026-12-24T08:00:00.000Z";
    const booked = (status: string, cod: number, over: Partial<FulfilmentRow> = {}, id = "C1") =>
      sent("ful_1", cod, {
        shipped_at: null,
        metadata: {
          cod_amount: cod,
          courier_booking: { courier: "pathao", consignment_id: id, status, status_at: T },
        },
        ...over,
      });
    expect(cashMayBeOut(order(booked("cancelled", 10080)))).toBe(false);
    const byHand = order(booked("cancelled", 10080, { shipped_at: S }));
    expect(cashMayBeOut(byHand)).toBe(true);
    expect(cashOut(byHand, pay(15080, byHand))).toBe(10080);
    // Cancelled after it left: it comes back.
    const later = order(booked("cancelled", 10080, { shipped_at: "2026-12-24T03:00:00.000Z" }));
    expect(cashMayBeOut(later)).toBe(false);
    // Out with the first booking when the total changed, then sent by hand or booked again for the
    // same amount, after an advance: the first booking's amount does not count.
    const first = order(booked("packed", 10080));
    const again = order(booked("packed", 10080, { shipped_at: S }, "C2"));
    for (const now of [byHand, again]) {
      expect(cashOut(now, pay(15080, first, 5000))).toBeNull();
      expect(nextToRecord(now, pay(15080, first, 5000))).toEqual({ kind: "all", amount: 10080 });
    }
  });

  it("a booking without an answer when the order changed: it still counts once it is booked", () => {
    const asked = order({
      id: "ful_1",
      created_at: T,
      metadata: { courier_booking_pending: { reference: "1", at: T } },
    });
    expect(cashOut(one, pay(15080, asked))).toBe(10080);
    expect(cashOut(order(sent("ful_1", 15080)), pay(15080, asked))).toBeNull();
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
    expect(cashMayBeOut({ fulfillments: [parcel(over)] })).toBe(out);
  });

  it("a part handed over without delivery has it only when nothing is delivered, or it left with it", () => {
    const service = parcel({ delivered_at: T, requires_shipping: false });
    const camera = { quantity: 1, requires_shipping: true };
    expect(cashMayBeOut({ items: [camera], fulfillments: [service] })).toBe(false);
    expect(cashMayBeOut({ items: [], fulfillments: [service] })).toBe(true);
    const sent = { ...service, metadata: { cod_amount: 5080 } };
    expect(cashMayBeOut({ items: [camera], fulfillments: [sent] })).toBe(true);
  });
});
