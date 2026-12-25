jest.mock("../couriers", () => ({
  ...jest.requireActual("../couriers"),
  trackingTemplates: async () => ({}),
}));
jest.mock("../email/order-emails", () => ({
  fulfilmentType: async (
    _c: unknown,
    o: { shipping_methods?: { shipping_option_id?: string }[] },
  ) => (o.shipping_methods?.[0]?.shipping_option_id === "so_pickup" ? "pickup" : "delivery"),
}));

import type { MedusaContainer } from "@medusajs/framework/types";
import type { CodOrder } from "../courier-api/booking";
import {
  exchangeMoney,
  exchangeViews,
  onlyReplacements,
  type OrderExchange,
} from "../order-exchange";
import { trackingView, type TrackingOrderRow } from "../order-tracking";

// Exchanges as the customer sees them (issue 2098): which parcel is the replacement's.

/** Rows of `shipment_event` (issue 483), oldest first. */
let rows: { fulfillment_id: string; status: string | null }[] = [];
afterEach(() => {
  rows = [];
});
const container = {
  resolve: () => ({
    listShipmentEvents: async () => rows,
    currentEvents: async (ids: string[]) =>
      rows.filter((e) => e.status && ids.includes(e.fulfillment_id)),
  }),
} as unknown as MedusaContainer;
const T = "2026-12-22T04:00:00.000Z";
const LATER = "2026-12-24T04:00:00.000Z";
const exchange = (over: Partial<OrderExchange> = {}): OrderExchange => ({
  order_id: "o1",
  type: "exchange",
  begun_at: "2026-12-23T04:00:00.000Z",
  replacement: [{ item_id: "new", title: "New camera", quantity: 2 }],
  to_return: [{ item_id: "old", title: "Old camera", quantity: 2, received: 1 }],
  missing: false,
  shipping_methods: [],
  ...over,
});
const parcel = (over: object, ...lines: [string, number][]) => ({
  id: "f",
  shipped_at: T as string | null,
  delivered_at: null as string | null,
  canceled_at: null as string | null,
  labels: [],
  items: lines.map(([line_item_id, quantity]) => ({ line_item_id, quantity })),
  ...over,
});
const order = (...fulfillments: ReturnType<typeof parcel>[]) =>
  ({
    id: "o1",
    display_id: 7,
    status: "pending",
    metadata: null,
    fulfillments,
  }) as TrackingOrderRow;

const first = parcel({ delivered_at: T }, ["old", 2]);
const replacement = parcel({ shipped_at: LATER }, ["new", 1]);

it("a parcel is the replacement's only when nothing else is in it", () => {
  const all = [exchange()];
  expect(onlyReplacements(replacement, all)).toBe(true);
  expect(onlyReplacements(first, all)).toBe(false);
  expect(onlyReplacements(parcel({}, ["new", 1], ["old", 1]), all)).toBe(false);
  expect(onlyReplacements(parcel({}), all)).toBe(false);
  expect(onlyReplacements(replacement, [])).toBe(false);
});

it("the order's own timeline keeps its first delivery", async () => {
  const both = order(first, { ...replacement, delivered_at: LATER });
  const view = await trackingView(container, both, [exchange()]);
  expect(view).toMatchObject({ status: "delivered", delivered_at: T });
  expect(view.shipments).toHaveLength(1);
});

it("staff's updates about the replacement's parcel are on that parcel, not on the order", async () => {
  const at = new Date(LATER);
  const event = { status: "out_for_delivery", branch: null, note: "Call first", note_public: true };
  rows = [{ ...event, fulfillment_id: "f2", happened_at: at } as never];
  const own = { ...first, id: "f1", delivered_at: null };
  const o = order(own, { ...replacement, id: "f2" });
  const view = await trackingView(container, o, [exchange()]);
  expect(view).toMatchObject({ status: "shipped", out_for_delivery_at: null });
  expect(view.shipments).toMatchObject([{ events: [] }]);
  const [shown] = await exchangeViews(container, o, [exchange()], false);
  expect(shown!.parcels).toMatchObject([
    { events: [{ status: "out_for_delivery", at: LATER, branch: null, note: "Call first" }] },
  ]);
});

it("a pickup order stays one when its replacement is delivered", async () => {
  const pickup = { id: "sm_1", shipping_option_id: "so_pickup" };
  const sent = { id: "sm_2", shipping_option_id: "so_dhaka" };
  const o = { ...order(first), shipping_methods: [sent, pickup] };
  const view = await trackingView(container, o, [exchange({ shipping_methods: [sent] })]);
  expect(view.fulfilment).toBe("pickup");
});

it("each of the replacement's parcels, and what is in none of them", async () => {
  const read = async (...f: ReturnType<typeof parcel>[]) =>
    (await exchangeViews(container, order(first, ...f), [exchange()], true))[0]!;
  expect(await read()).toMatchObject({ parcels: [], waiting: 2, pickup: false });
  // Packed, not handed over: it has not left yet. A cancelled parcel is none.
  const packed = { ...replacement, shipped_at: null };
  expect(await read(packed)).toMatchObject({ parcels: [], waiting: 2 });
  expect(await read({ ...replacement, canceled_at: LATER })).toMatchObject({ waiting: 2 });
  expect(await read(replacement)).toMatchObject({
    parcels: [{ shipped_at: LATER, delivered_at: null }],
    waiting: 1,
  });
  expect(await read(replacement, replacement)).toMatchObject({ waiting: 0 });
});

it("pickup: only a 'ready' said after the exchange began is about the replacement", async () => {
  const pickup = exchange({ shipping_methods: [{ shipping_option_id: "so_pickup" }] });
  const read = async (at: string) =>
    (
      await exchangeViews(
        container,
        { ...order(first), metadata: { pickup_ready: { at } } },
        [pickup],
        true,
      )
    )[0];
  expect(await read(T)).toMatchObject({ pickup: true, pickup_ready: false });
  expect(await read(LATER)).toMatchObject({ pickup: true, pickup_ready: true });
});

it("a guest reads quantities, never which product or line it is", async () => {
  const guest = await exchangeViews(container, order(first), [exchange()], false);
  expect(guest[0]).toMatchObject({
    replacement: [{ quantity: 2 }],
    to_return: [{ quantity: 2, received: 1 }],
  });
  expect(JSON.stringify(guest)).not.toMatch(/camera|item_id|title/);
  const own = await exchangeViews(container, order(first), [exchange()], true);
  expect(own[0]!.replacement).toEqual([{ item_id: "new", title: "New camera", quantity: 2 }]);
});

describe("exchangeMoney: total 12,080 with the old product of 5,000 and the new one of 7,000", () => {
  const paid = { provider_id: "pp_system_default", amount: 5080, captured_at: T };
  const open = { provider_id: "pp_system_default", amount: 2000 };
  const gone = (cod_amount: number, over: object = {}) => ({
    id: "f1",
    created_at: T,
    shipped_at: T,
    delivered_at: T,
    requires_shipping: true,
    metadata: { cod_amount },
    ...over,
  });
  const money = (payments: object[], fulfillments: object[], over: object = {}) =>
    exchangeMoney({
      version: 2,
      summary: { pending_difference: 7000 },
      items: [
        {
          id: "old",
          quantity: 1,
          unit_price: 5000,
          is_tax_inclusive: true,
          requires_shipping: true,
          detail: { return_requested_quantity: 1 },
        },
      ],
      returns: [{ status: "requested", exchange_id: "e", items: [{ item_id: "old" }] }],
      fulfillments,
      payment_collections: [{ payments }],
      ...over,
    } as unknown as CodOrder);

  it("paid before the first parcel: what is paid and what the replacement costs more", () => {
    expect(money([paid, open], [gone(0)])).toEqual({ to_return: 5000, paid: 5080, due: 2000 });
  });
  it("the shop owes the customer: nothing to pay", () => {
    expect(money([paid], [gone(0)], { summary: { pending_difference: 3000 } })).toEqual({
      to_return: 5000,
      paid: 5080,
      due: 0,
    });
  });
  it("nothing is said when our records are not certain", () => {
    // The first parcel brought cash and a new amount is open: staff read "Check".
    expect(money([paid, open], [gone(5080)])).toBeNull();
    // Delivered, its cash not recorded.
    expect(
      money([{ ...open, amount: 7080 }], [gone(5080)], { summary: { pending_difference: 12080 } }),
    ).toBeNull();
    // Open, but not with a courier.
    expect(money([paid, { ...open, provider_id: "pp_other" }], [gone(0)])).toBeNull();
    expect(money([paid, open], [gone(0)], { summary: null })).toBeNull();
  });
});
