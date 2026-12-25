import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { RETURN_NOTICE_MODULE } from "../modules/return-notice";
import type ReturnNoticeModuleService from "../modules/return-notice/service";
import { SHOP_SETTINGS_MODULE } from "../modules/shop-settings";
import type ShopSettingsModuleService from "../modules/shop-settings/service";

/**
 * Customer return request (issue 230): a signed-in customer may ask to return items of their own
 * delivered order while the return window is open. The window is Business settings → Support →
 * "Replacement period (days)", counted from the delivery; not set = returns by request are not
 * offered. The rule lives here so both routes (what may be returned, the request) and the tests
 * share it. The request is Medusa's native return left open and unconfirmed (security review of
 * PR 1680): it changes no total and no payment. Staff open the order's return in the admin, where
 * the items, reason and note are filled in, and confirm or cancel it; then receive, refund or
 * exchange as usual. While it waits the order has an open change, so one request at a time.
 */

/** Order fields `returnView` reads (query.graph on "order"). */
export const RETURN_FIELDS = [
  "id",
  "status",
  "customer_id",
  "is_draft_order",
  "items.id",
  "items.title",
  "items.product_title",
  "items.thumbnail",
  "items.metadata",
  "items.detail.quantity",
  "items.detail.fulfilled_quantity",
  "items.detail.delivered_quantity",
  "items.detail.return_requested_quantity",
  "items.detail.return_received_quantity",
  "items.detail.return_dismissed_quantity",
  "fulfillments.delivered_at",
  "fulfillments.canceled_at",
  "fulfillments.location_id",
];

type Quantity = number | string | null | undefined;

export type ReturnOrderRow = {
  id: string;
  status: string;
  customer_id: string | null;
  is_draft_order: boolean;
  items?:
    | ({
        id: string;
        title?: string | null;
        product_title?: string | null;
        thumbnail?: string | null;
        metadata?: Record<string, unknown> | null;
        detail?: {
          quantity?: Quantity;
          fulfilled_quantity?: Quantity;
          delivered_quantity?: Quantity;
          return_requested_quantity?: Quantity;
          return_received_quantity?: Quantity;
          return_dismissed_quantity?: Quantity;
        } | null;
      } | null)[]
    | null;
  fulfillments?:
    | ({
        delivered_at?: string | Date | null;
        canceled_at?: unknown;
        location_id?: string | null;
      } | null)[]
    | null;
  /** The order's open (pending or requested) change, if any: `ownOrderForReturn` fills it in. */
  open_change?: { change_type?: string | null; created_by?: string | null } | null;
  /** How many of the customer's own requests staff cancelled: `ownOrderForReturn` fills it in. */
  cancelled_requests?: number;
};

/**
 * Why a return cannot be requested, or null when it can.
 * - `not_offered`: the shop has no return window set.
 * - `not_delivered`: some of the order is not delivered yet (an open return would stop staff
 *   packing, shipping and delivering the rest), or the order is cancelled.
 * - `window_closed`: the window after the (last) delivery has passed.
 * - `nothing_left`: every delivered unit is already in a return.
 * - `request_pending`: this customer's own request is waiting for staff.
 * - `request_limit`: staff cancelled `MAX_CANCELLED_REQUESTS` of their requests: call the shop.
 * - `change_open`: staff have a change open on the order (an edit, return, exchange or claim).
 */
export type ReturnBlock =
  | "not_offered"
  | "not_delivered"
  | "request_pending"
  | "window_closed"
  | "request_limit"
  | "change_open"
  | "nothing_left";

/** After staff cancelled this many online requests on an order, the next one is by phone. */
const MAX_CANCELLED_REQUESTS = 2;

const DAY_MS = 24 * 60 * 60 * 1000;

/** The return window in days from Business settings, or null when returns are not offered. */
export async function returnWindowDays(container: MedusaContainer): Promise<number | null> {
  const business = (await container
    .resolve<ShopSettingsModuleService>(SHOP_SETTINGS_MODULE)
    .getSetting("business")) as { support?: { return_period_days?: unknown } } | null;
  const days = business?.support?.return_period_days;
  return typeof days === "number" && Number.isInteger(days) && days > 0 ? days : null;
}

/**
 * What the customer may return now. `items` are the lines with their returnable quantity:
 * delivered, less what is already in a return (requested, received or dismissed). `requested`
 * says a return already exists for some unit, or the customer's request is waiting for staff.
 * `location_id` is where the order shipped from: a request goes back there until staff choose
 * another location.
 */
export function returnView(order: ReturnOrderRow, windowDays: number | null, now = new Date()) {
  const parcels = (order.fulfillments ?? []).filter((f) => f && !f.canceled_at);
  const delivered = parcels.filter((f) => f!.delivered_at);
  const last = delivered.map((f) => new Date(f!.delivered_at!).getTime()).sort((a, b) => b - a)[0];
  const deadline =
    windowDays && last !== undefined ? new Date(last + windowDays * DAY_MS).toISOString() : null;
  const n = (v: Quantity) => Number(v ?? 0);
  // The online-payment fee line (issue 494) is never packed or returned.
  const lines = (order.items ?? []).flatMap((i) => (i && !i.metadata?.payment_fee ? [i] : []));
  const allDelivered =
    delivered.length > 0 &&
    delivered.length === parcels.length &&
    lines.every((i) => n(i.detail?.fulfilled_quantity) >= n(i.detail?.quantity));
  const items = lines.map((i) => ({
    id: i.id,
    title: i.product_title ?? i.title ?? "",
    thumbnail: i.thumbnail ?? null,
    returnable_quantity: Math.max(
      0,
      n(i.detail?.delivered_quantity) -
        n(i.detail?.return_requested_quantity) -
        n(i.detail?.return_received_quantity) -
        n(i.detail?.return_dismissed_quantity),
    ),
  }));
  const change = order.open_change;
  const ownRequest =
    !!change &&
    change.change_type === "return_request" &&
    !!order.customer_id &&
    change.created_by === order.customer_id;
  const block: ReturnBlock | null = !windowDays
    ? "not_offered"
    : order.status === "canceled" || !allDelivered
      ? "not_delivered"
      : ownRequest
        ? "request_pending"
        : now.getTime() > last! + windowDays * DAY_MS
          ? "window_closed"
          : (order.cancelled_requests ?? 0) >= MAX_CANCELLED_REQUESTS
            ? "request_limit"
            : change
              ? "change_open"
              : items.every((i) => i.returnable_quantity === 0)
                ? "nothing_left"
                : null;
  return {
    block,
    window_days: windowDays,
    deadline,
    requested:
      ownRequest ||
      lines.some(
        (i) => n(i.detail?.return_requested_quantity) + n(i.detail?.return_received_quantity) > 0,
      ),
    items: block ? [] : items.filter((i) => i.returnable_quantity > 0),
    location_id: delivered[0]?.location_id ?? null,
  };
}

/** The signed-in customer's own order (never a draft), or undefined: the routes answer 404. */
export async function ownOrderForReturn(
  container: MedusaContainer,
  orderId: string,
  customerId: string | undefined,
): Promise<ReturnOrderRow | undefined> {
  const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "order",
    fields: RETURN_FIELDS,
    filters: { id: orderId },
  });
  const order = data[0] as unknown as ReturnOrderRow | undefined;
  if (!order || order.is_draft_order || !customerId || order.customer_id !== customerId) {
    return undefined;
  }
  const returns = await orderReturns(container, orderId);
  return {
    ...order,
    open_change: await openOrderChange(container, orderId),
    cancelled_requests: returns.filter(
      (r) => r.created_by === customerId && (r.deleted_at || r.canceled_at),
    ).length,
  };
}

/**
 * How a return stands, for the customer. From Medusa's own fields; only
 * `finished` and the message of a declined or closed one are stored (`return_notice`, issue 1835).
 * - `asked`: the customer's own request, which staff have not decided on (an open return).
 * - `accepted`: staff confirmed the return. Says nothing about a refund.
 * - `received`: staff received products from it, all or some.
 * - `declined`: staff cancelled the customer's request instead of confirming it (core deletes it).
 * - `closed`: staff cancelled the customer's return after accepting it, before any product came.
 * - `refund_noted`: received, and a refund was recorded on the order after that (issue 2098). Medusa
 *   ties a refund to the order, not to a return, and does not know whether the money was sent.
 * - `finished`: staff marked their work on a received return as finished. Says nothing about money.
 */
export type ReturnState =
  "asked" | "accepted" | "received" | "refund_noted" | "finished" | "declined" | "closed";

export type ReturnRow = {
  id: string;
  status: string;
  created_by?: string | null;
  created_at: string | Date;
  canceled_at?: unknown;
  deleted_at?: unknown;
  exchange_id?: string | null;
  claim_id?: string | null;
  /** Set once every unit arrived; until then `updated_at` is the last time some did. */
  received_at?: string | Date | null;
  updated_at?: string | Date | null;
};

/** What staff said about a return (`return_notice`). */
export type ReturnNoticeRow = {
  return_id: string;
  message?: string | null;
  finished_at?: unknown;
};

/**
 * The state of one return, or null when the customer never reads about it. Of a return staff
 * began, only what they confirmed: their drafts and what they cancelled stay inside. The goods
 * coming back in an exchange or a claim are a return row too, but not a return for the customer
 * (lib/order-exchange.ts shows those). `lastRefund`: only the customer's answers pass it.
 */
export function returnState(
  r: ReturnRow,
  customerId: string | null,
  notice?: ReturnNoticeRow,
  lastRefund?: Date | null,
): ReturnState | null {
  if (r.exchange_id || r.claim_id) return null;
  const own = !!customerId && r.created_by === customerId;
  if (r.deleted_at) return own ? "declined" : null;
  if (r.canceled_at) return own ? "closed" : null;
  if (r.status === "requested") return "accepted";
  if (r.status === "received" || r.status === "partially_received") {
    if (notice?.finished_at) return "finished";
    const received = r.received_at ?? r.updated_at;
    return lastRefund && received && lastRefund >= new Date(received) ? "refund_noted" : "received";
  }
  return r.status === "open" && own ? "asked" : null;
}

/**
 * Every return with a state, newest first, for staff (issue 1835). `shown`: the customer sees it;
 * a declined or closed one only while it is the newest.
 */
export function returnList(
  rows: ReturnRow[],
  customerId: string | null,
  notices: ReturnNoticeRow[] = [],
  lastRefund?: Date | null,
) {
  const byReturn = new Map(notices.map((n) => [n.return_id, n]));
  return rows
    .flatMap((r) => {
      const notice = byReturn.get(r.id);
      const state = returnState(r, customerId, notice, lastRefund);
      if (!state) return [];
      const refused = state === "declined" || state === "closed";
      return [
        {
          id: r.id,
          state,
          begun_at: new Date(r.created_at).toISOString(),
          message: (refused && notice?.message) || null,
          by_customer: !!customerId && r.created_by === customerId,
          partly_received: r.status === "partially_received",
          refused,
        },
      ];
    })
    .sort((a, b) => b.begun_at.localeCompare(a.begun_at))
    .map(({ refused, ...r }, i) => ({ ...r, shown: i === 0 || !refused }));
}

/** The returns to show with an order: their state, the day they were begun and staff's message. */
export function returnStates(...args: Parameters<typeof returnList>) {
  return returnList(...args)
    .filter((r) => r.shown)
    .map(({ state, begun_at, message }) => ({ state, begun_at, ...(message ? { message } : {}) }));
}

type OrderOfReturns = { id: string; customer_id: string | null };

/** `returnList` of an order, for the staff card. */
export async function orderReturnList(container: MedusaContainer, order: OrderOfReturns) {
  const list = returnList(...(await returnsWithNotices(container, order)));
  const partly = list.filter((r) => r.partly_received).map((r) => r.id);
  const waiting = partly.length ? await stillWaiting(container, partly) : new Set<string>();
  return list.map((r) => ({ ...r, partly_received: waiting.has(r.id) }));
}

/**
 * The units staff confirmed as received, by "return id:line id". Medusa 2.23 keeps "partially
 * received", and the last quantity only, when the units of one line arrive on different days, so
 * this adds up what staff confirmed each time.
 */
export async function receivedUnits(container: MedusaContainer, returnIds: string[]) {
  const received = new Map<string, number>();
  if (!returnIds.length) return received;
  const changes = await container
    .resolve(Modules.ORDER)
    .listOrderChanges({ return_id: returnIds, status: "confirmed" } as object, {
      relations: ["actions"],
      take: null,
    });
  for (const change of changes) {
    for (const a of change.actions ?? []) {
      if (!["RECEIVE_RETURN_ITEM", "RECEIVE_DAMAGED_RETURN_ITEM"].includes(a.action)) continue;
      const { reference_id, quantity } = a.details as { reference_id: string; quantity: number };
      const line = `${change.return_id}:${reference_id}`;
      received.set(line, (received.get(line) ?? 0) + Number(quantity));
    }
  }
  return received;
}

/** Which of these partly received returns still wait for products. */
export async function stillWaiting(container: MedusaContainer, returnIds: string[]) {
  const [returns, received] = await Promise.all([
    container
      .resolve(Modules.ORDER)
      .listReturns({ id: returnIds }, { relations: ["items"], take: null }),
    receivedUnits(container, returnIds),
  ]);
  return new Set(
    returns
      .filter((r) =>
        (r.items ?? []).some(
          (i) => (received.get(`${r.id}:${i.item_id}`) ?? 0) < Number(i.quantity),
        ),
      )
      .map((r) => r.id),
  );
}

/**
 * Which of these partly received returns are over, for the order queue (issue 1900): every
 * product arrived after all, or staff marked the return as finished.
 */
export async function overReturns(container: MedusaContainer, returnIds: string[]) {
  if (!returnIds.length) return new Set<string>();
  const [waiting, notices] = await Promise.all([
    stillWaiting(container, returnIds),
    container
      .resolve<ReturnNoticeModuleService>(RETURN_NOTICE_MODULE)
      .listReturnNotices({ return_id: returnIds }, { take: null as never }),
  ]);
  const finished = new Set(notices.filter((n) => n.finished_at).map((n) => n.return_id));
  return new Set(returnIds.filter((id) => finished.has(id) || !waiting.has(id)));
}

/** `returnStates` of an order, for the tracking answers (signed in and guest). */
export async function orderReturnStates(container: MedusaContainer, order: OrderOfReturns) {
  const [rows, customerId, notices] = await returnsWithNotices(container, order);
  const came = rows.some((r) => returnState(r, customerId) === "received");
  return returnStates(
    rows,
    customerId,
    notices,
    came ? await lastRefund(container, order.id) : null,
  );
}

/** When a refund was last recorded on the order, or null. */
async function lastRefund(container: MedusaContainer, orderId: string): Promise<Date | null> {
  const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "order",
    fields: ["payment_collections.payments.refunds.created_at"],
    filters: { id: orderId },
  });
  const [order] = data as unknown as {
    payment_collections?: { payments?: { refunds?: { created_at: string | Date }[] }[] }[];
  }[];
  const times = (order?.payment_collections ?? [])
    .flatMap((c) => c.payments ?? [])
    .flatMap((p) => p.refunds ?? [])
    .map((r) => new Date(r.created_at).getTime());
  return times.length ? new Date(Math.max(...times)) : null;
}

async function returnsWithNotices(
  container: MedusaContainer,
  order: OrderOfReturns,
): Promise<[ReturnRow[], string | null, ReturnNoticeRow[]]> {
  const rows = await orderReturns(container, order.id);
  const notices = rows.length
    ? await container
        .resolve<ReturnNoticeModuleService>(RETURN_NOTICE_MODULE)
        .listReturnNotices({ return_id: rows.map((r) => r.id) }, { take: null as never })
    : [];
  return [rows, order.customer_id, notices];
}

export const RETURN_ROW_FIELDS = [
  "id",
  "status",
  "created_by",
  "created_at",
  "canceled_at",
  "deleted_at",
  "exchange_id",
  "claim_id",
  "received_at",
  "updated_at",
];

/**
 * Every return of the order. A request staff cancel before confirming it is soft-deleted by core;
 * one they confirmed and then cancelled keeps its row with `canceled_at`.
 */
const orderReturns = (container: MedusaContainer, orderId: string): Promise<ReturnRow[]> =>
  container.resolve(Modules.ORDER).listReturns(
    { order_id: orderId } as object, // typed as an order filter in core
    { select: RETURN_ROW_FIELDS as never, withDeleted: true, take: null },
  ) as Promise<unknown> as Promise<ReturnRow[]>;

/** The order's open change, or null: Medusa allows one at a time (edit, return, claim …). */
export async function openOrderChange(container: MedusaContainer, orderId: string) {
  const [open] = await container.resolve(Modules.ORDER).listOrderChanges(
    { order_id: orderId, status: ["pending", "requested"] },
    {
      select: ["id", "change_type", "created_by", "return_id", "claim_id", "exchange_id"],
      take: 1,
    },
  );
  return open ?? null;
}

/** The reasons a customer picks from, with the Bangla label the seed stores (issue 348). */
export async function returnReasons(container: MedusaContainer) {
  const reasons = await container
    .resolve(Modules.ORDER)
    .listReturnReasons({}, { order: { created_at: "ASC" } });
  return reasons.map((r) => {
    const bn = (r.metadata as { label_bn?: unknown } | null)?.label_bn;
    return {
      id: r.id,
      value: r.value,
      label: { en: r.label, bn: typeof bn === "string" ? bn : "" },
    };
  });
}

/** Longest note kept with a request, in characters. */
export const RETURN_NOTE_MAX = 500;
