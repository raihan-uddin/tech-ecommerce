import { COD_PROVIDER } from "../../seed-store";
import {
  balanceOf,
  deliveredCash,
  deliveredCod,
  type FulfilmentRow,
  type OrderRow,
} from "../booking";

// Issue 499: whose delivered parcel's cash is still to be recorded, and how much. An amount only
// when the records are certain; null = staff check.

const AT = "2026-12-20T10:00:00Z";
const parcel = (id: string, over: Partial<FulfilmentRow> = {}): FulfilmentRow => ({
  id,
  created_at: `2026-12-1${id}T10:00:00Z`,
  ...over,
});
const sent = (cod_amount?: number) => ({
  shipped_at: AT,
  metadata: { courier: "Pathao", ...(cod_amount !== undefined && { cod_amount }) },
});
const booked = (cod_amount: number, booking: object) => ({
  shipped_at: AT,
  metadata: { cod_amount, courier_booking: { consignment_id: "C1", ...booking } },
});
const done = { delivered_at: AT };
/** Packed without delivery and handed over: never marked shipped, so no amount is saved. */
const handed = { ...done, requires_shipping: false };
const toPack = { items: [{ quantity: 1, requires_shipping: true }] };
type Payment = NonNullable<
  NonNullable<OrderRow["payment_collections"]>[number]["payments"]
>[number];

function order(
  fulfillments: FulfilmentRow[],
  { payment = {}, balance = 2000 }: { payment?: Partial<Payment>; balance?: number } = {},
) {
  return {
    fulfillments,
    summary: { pending_difference: balance },
    payment_collections: [
      { payments: [{ amount: 2000, provider_id: COD_PROVIDER, captures: [], ...payment }] },
    ],
  };
}
const answer = (o: ReturnType<typeof order>) => {
  const cash = deliveredCod(o);
  return cash && [cash.parcel.id, cash.amount];
};

describe("deliveredCod (issue 499)", () => {
  it.each<[string, ReturnType<typeof order>, [string, number | null] | null]>([
    ["nothing packed", order([]), null],
    ["on its way", order([parcel("1", sent(2000))]), null],
    ["delivered with the full cash", order([parcel("1", { ...sent(2000), ...done })]), ["1", 2000]],
    [
      "delivered, no saved amount, one parcel",
      order([parcel("1", { ...sent(), ...done })]),
      ["1", 2000],
    ],
    ["marked delivered without a shipment", order([parcel("1", done)]), ["1", 2000]],
    [
      "marked delivered without a shipment, then the parcel whose label had the cash is cancelled",
      order([parcel("1", { canceled_at: "2026-12-20T11:00:00Z" }), parcel("2", done)]),
      ["2", null],
    ],
    [
      "marked delivered without a shipment, another parcel was cancelled before",
      order([parcel("1", { canceled_at: "2026-12-20T09:00:00Z" }), parcel("2", done)]),
      ["2", 2000],
    ],
    [
      "recorded already",
      order([parcel("1", { ...sent(2000), ...done })], {
        payment: { captured_at: AT, captures: [{ amount: 2000 }] },
        balance: 0,
      }),
      null,
    ],
    [
      "an advance taken off before it left",
      order([parcel("1", { ...sent(1500), ...done })], {
        payment: { captures: [{ amount: 500 }] },
        balance: 1500,
      }),
      ["1", 1500],
    ],
    [
      "part recorded after it left",
      order([parcel("1", { ...sent(2000), ...done })], {
        payment: { captures: [{ amount: 500 }] },
        balance: 1500,
      }),
      ["1", null],
    ],
    [
      "part recorded and no saved amount",
      order([parcel("1", { ...sent(), ...done })], {
        payment: { captures: [{ amount: 500 }] },
        balance: 1500,
      }),
      ["1", null],
    ],
    [
      "the order was edited: its balance is another one",
      order([parcel("1", { ...sent(2000), ...done })], { balance: 1000 }),
      ["1", null],
    ],
    ["sent out with another amount", order([parcel("1", { ...sent(1800), ...done })]), ["1", null]],
    [
      "two delivered, one had the cash",
      order([parcel("1", { ...sent(2000), ...done }), parcel("2", { ...sent(0), ...done })]),
      ["1", 2000],
    ],
    [
      "the one with the cash delivered, the other not packed out yet",
      order([parcel("1", { ...sent(2000), ...done }), parcel("2")]),
      ["1", 2000],
    ],
    [
      "only the one without cash delivered",
      order([parcel("1", sent(2000)), parcel("2", { ...sent(0), ...done })]),
      null,
    ],
    [
      "delivered without cash, and the one with the cash is coming back",
      order([
        parcel("1", booked(2000, { status: "returning" })),
        parcel("2", { ...sent(0), ...done }),
      ]),
      ["2", null],
    ],
    [
      "two parcels sent out with the full cash",
      order([parcel("1", { ...sent(2000), ...done }), parcel("2", sent(2000))]),
      ["1", null],
    ],
    [
      "two parcels, one of unknown cash",
      order([parcel("1", { ...sent(2000), ...done }), parcel("2", sent())]),
      ["1", null],
    ],
    [
      "sent again after the first came back",
      order([
        parcel("1", booked(2000, { status: "returned" })),
        parcel("2", { ...sent(2000), ...done }),
      ]),
      ["2", 2000],
    ],
    [
      "delivered, then a cancel with no clear answer",
      order([
        parcel("1", { ...booked(2000, { status: "in_transit", cancel_unclear: AT }), ...done }),
      ]),
      ["1", null],
    ],
    [
      "a test booking",
      order([parcel("1", { ...booked(2000, { status: "delivered", sandbox: true }), ...done })]),
      null,
    ],
    ["a cancelled parcel", order([parcel("1", { ...sent(2000), ...done, canceled_at: AT })]), null],
    [
      "a part handed over, the real parcel not packed yet",
      { ...order([parcel("1", handed)]), ...toPack },
      null,
    ],
    [
      "a part handed over, the real parcel on its way",
      order([parcel("1", handed), parcel("2", sent(2000))]),
      null,
    ],
    [
      "a part handed over, the real parcel delivered",
      order([parcel("1", handed), parcel("2", { ...sent(2000), ...done })]),
      ["2", 2000],
    ],
    [
      "the same, but the real parcel was sent out without cash",
      order([parcel("1", handed), parcel("2", { ...sent(0), ...done })]),
      ["1", null],
    ],
    [
      "a part handed over, the real parcel packed and not sent",
      order([parcel("1", handed), parcel("2")]),
      null,
    ],
    [
      "the real parcel packed first and delivered, then the part",
      order([parcel("1", { ...sent(2000), ...done }), parcel("2", handed)]),
      ["1", 2000],
    ],
    [
      "a part handed over, the real parcel of unknown cash",
      order([parcel("1", handed), parcel("2", { ...sent(), ...done })]),
      ["2", null],
    ],
    // No part needs delivery (a product may just miss its shipping profile): like any parcel.
    ["one part, no delivery in the order", order([parcel("1", handed)]), ["1", 2000]],
    [
      "two parts handed over, no delivery in the order",
      order([parcel("1", handed), parcel("2", handed)]),
      ["1", null],
    ],
    [
      "no delivery in the order, one part not handed over yet",
      order([parcel("1", handed), parcel("2", { requires_shipping: false })]),
      ["1", null],
    ],
  ])("%s", (_, o, expected) => expect(answer(o)).toEqual(expected));
});

describe("deliveredCash: what delivered parcels brought while more is to come (issue 2100)", () => {
  const LATER = "2026-12-21T10:00:00Z";
  const first = (cod?: number) => parcel("1", { ...sent(cod), ...done });
  const at = (created_at: string, amount: number) => ({ captures: [{ amount, created_at }] });
  type Order = Parameters<typeof deliveredCash>[0];
  const toCome = (o: object) => ({ ...o, ...toPack }) as Order;
  const leftLater = (cod: number) => ({ ...sent(cod), shipped_at: "2026-12-23T10:00:00Z" });
  const withPayments = (o: Order, payments: Payment[]): Order => ({
    ...o,
    payment_collections: [...o.payment_collections!, { payments }],
  });
  it.each<[string, Parameters<typeof deliveredCash>[0], number | null]>([
    ["nothing recorded yet", toCome(order([first(5080)])), 5080],
    ["all of it recorded", toCome(order([first(5080)], { payment: at(LATER, 5080) })), 0],
    [
      "an advance from before it left is not its cash",
      toCome(order([first(3080)], { payment: at("2026-12-19T10:00:00Z", 2000) })),
      3080,
    ],
    [
      "the customer paid less, as staff said",
      toCome(
        order([first(5080)], {
          payment: {
            ...at(LATER, 80),
            payment_session: {
              metadata: { paid_less: { at: LATER, by: null, to_collect: 5080, paid: 80 } },
            },
          },
        }),
      ),
      0,
    ],
    ["sent to collect nothing", toCome(order([first(0)])), 0],
    [
      "online money received since is not its cash",
      withPayments(toCome(order([first(5080)])), [
        { amount: 2000, provider_id: "pp_bkash", captures: [{ amount: 2000, created_at: LATER }] },
      ]),
      5080,
    ],
    [
      "an online payment was counted instead of its cash",
      toCome(
        order([first(5080)], {
          payment: {
            amount: 5080,
            canceled_at: LATER,
            payment_session: { metadata: { cash_settled_at: LATER } },
          },
        }),
      ),
      0,
    ],
    [
      "a part of the next parcel's cash was paid in advance, and that parcel is delivered too",
      toCome(
        order(
          [first(5080), parcel("2", { ...leftLater(1500), delivered_at: "2026-12-24T10:00:00Z" })],
          {
            payment: {
              captures: [
                { amount: 5080, created_at: LATER },
                { amount: 500, created_at: "2026-12-22T10:00:00Z" },
              ],
            },
          },
        ),
      ),
      1500,
    ],
    [
      "the customer paid less, the rest came in later: not the next parcel's cash",
      withPayments(
        toCome(
          order(
            [
              first(5080),
              parcel("2", { ...leftLater(1500), delivered_at: "2026-12-24T10:00:00Z" }),
            ],
            {
              payment: {
                ...at(LATER, 80),
                payment_session: {
                  metadata: { paid_less: { at: LATER, by: null, to_collect: 5080, paid: 80 } },
                },
              },
            },
          ),
        ),
        [
          {
            amount: 5000,
            provider_id: COD_PROVIDER,
            captures: [{ amount: 5000, created_at: "2026-12-25T10:00:00Z" }],
            payment_session: { metadata: { late_for: "pay_1" } },
          },
        ],
      ),
      1500,
    ],
    ["the next parcel is on its way with cash", order([first(0), parcel("2", sent(2000))]), 0],
    ["the next one is on its way without cash", order([first(0), parcel("2", sent(0))]), null],
    [
      "the next one is coming back",
      order([first(0), parcel("2", booked(2000, { status: "returning" }))]),
      0,
    ],
    [
      "the next one's booking was cancelled in the shop",
      order([
        first(0),
        parcel("2", { ...booked(2000, { status: "cancelled" }), shipped_at: undefined }),
      ]),
      0,
    ],
    [
      "marked as shipped only after it was delivered and its cash recorded",
      toCome(
        order(
          [first(5080)].map((f) => ({ ...f, shipped_at: "2026-12-22T10:00:00Z" })),
          {
            payment: at(LATER, 5080),
          },
        ),
      ),
      0,
    ],
    ["no amount was saved for it", toCome(order([first()])), null],
    ["nothing more is to come", order([first(5080)]), null],
    ["nothing is delivered", toCome(order([parcel("1", sent(5080))])), null],
    [
      "paid at the showroom",
      toCome(order([first(0)], { payment: { provider_id: "pp_showroom_default" } })),
      null,
    ],
  ])("%s", (_, o, expected) => expect(deliveredCash(o)).toBe(expected));
  it("then the cash list has nothing for this order yet", () => {
    expect(deliveredCod(toCome(order([first(0)])))).toBeNull();
  });
  it.each([
    [
      "is coming back: check, never certain",
      "returning",
      AT,
      { parcel: { id: "1" }, amount: null },
    ],
    ["was cancelled at the courier after it left: the same", "cancelled", AT, { amount: null }],
    // As one that was never booked: the first one's cash is recorded, and this one is still to go.
    ["has a booking that was cancelled in the shop: not listed", "cancelled", undefined, null],
  ])(
    "the first one's cash is recorded; a next parcel with the same amount %s",
    (_, status, shipped_at, expected) => {
      const second = parcel("2", { ...booked(2000, { status }), shipped_at });
      const recorded = {
        amount: 2000,
        captured_at: LATER,
        captures: [{ amount: 2000, created_at: LATER }],
      };
      const o = withPayments(order([first(2000), second]) as Order, [
        { ...recorded, provider_id: COD_PROVIDER },
      ]);
      if (expected) expect(deliveredCod(o)).toMatchObject(expected);
      else expect(deliveredCod(o)).toBeNull();
      // Its cash is not recorded: always listed.
      expect(deliveredCod(order([first(2000), second]))).toMatchObject({ parcel: { id: "1" } });
    },
  );
});

describe("balanceOf: goods of an accepted exchange or claim that are still coming back (issue 2072)", () => {
  const back = (units: number, line: object = {}, r: object = {}) =>
    Math.round(
      balanceOf({
        version: 3,
        summary: { pending_difference: 5000 },
        items: [
          {
            id: "old",
            quantity: 2,
            unit_price: 2500,
            ...line,
          },
          { id: "other", quantity: 1, unit_price: 900 },
        ],
        returns: [
          {
            status: "requested",
            exchange_id: "ex",
            items: [{ item_id: "old", quantity: units }],
            ...r,
          },
          // Plain returns: another line, and a unit of the same one.
          { status: "requested", items: [{ item_id: "other", quantity: 1 }] },
          { status: "requested", items: [{ item_id: "old", quantity: 1 }] },
        ],
      }),
    );
  it.each<[string, number, number]>([
    ["both units on their way", back(2), 0],
    ["one of two asked back", back(1), 2500],
    [
      "one of them arrived, one is still coming",
      back(
        2,
        {},
        {
          status: "partially_received",
          items: [{ item_id: "old", quantity: 2, received_quantity: 1 }],
        },
      ),
      2500,
    ],
    [
      "one arrived broken, one is still coming",
      back(
        2,
        {},
        {
          status: "partially_received",
          items: [{ item_id: "old", quantity: 2, received_quantity: 1, damaged_quantity: 1 }],
        },
      ),
      2500,
    ],
    [
      "both arrived, one of them broken",
      back(
        2,
        {},
        {
          status: "partially_received",
          items: [{ item_id: "old", quantity: 2, received_quantity: 2, damaged_quantity: 1 }],
        },
      ),
      5000,
    ],
    ["a claim", back(2, {}, { exchange_id: null, claim_id: "c" }), 0],
    ["not accepted by staff yet", back(2, {}, { status: "open" }), 5000],
    ["cancelled", back(2, {}, { status: "canceled" }), 5000],
    [
      "a discount of 500 on the line, not the ones of older versions",
      back(2, {
        adjustments: [
          { amount: 500, version: 2 },
          { amount: 500, version: 3 },
        ],
      }),
      500,
    ],
    ["tax on top of the price", back(2, { tax_lines: [{ rate: 10 }] }), -500],
    ["tax in the price", back(2, { tax_lines: [{ rate: 10 }], is_tax_inclusive: true }), 0],
  ])("%s", (_name, got, expected) => expect(got).toBe(expected));
  it("is not a number when the balance was not read", () => {
    expect(balanceOf({ items: [] })).toBeNaN();
  });
});
