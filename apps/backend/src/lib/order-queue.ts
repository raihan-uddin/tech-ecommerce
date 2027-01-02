import type { MedusaNextFunction, MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import type { MedusaContainer } from "@medusajs/framework/types";
import { Modules } from "@medusajs/framework/utils";
import { getOrderDetailWorkflow, getOrdersListWorkflow } from "@medusajs/medusa/core-flows";
import { COD_OUTCOMES, type CodOutcome } from "../workflows/orders/append-cod-call";
import { courierName } from "./couriers";
import { realOrderNumber } from "./order-number";
import { addPaid, type PaidOrder } from "./order-paid";
import { overReturns } from "./order-return";
import {
  getStoreStatus,
  STORE_STATUSES,
  type StatusSource,
  type StoreStatus,
} from "./order-status";
import { linesWithoutStock } from "./packing-location";
import { paymentFeeOf } from "./settings/schemas";
import { openStockShort, USE_RESERVED } from "./stock-short";
import {
  COD_PROVIDER,
  DELIVERY_DHAKA,
  DELIVERY_OUTSIDE,
  SHOWROOM_PROVIDER,
  STORE_PICKUP,
} from "./seed-store";

/**
 * Order queue (#342): the order list staff work from, with the filters a Bangladeshi shop needs
 * (payment method, COD call result, inside / outside Dhaka, pickup, district). Most of these live
 * in metadata or behind links, so the newest QUEUE_CAP orders of the date range are read and
 * filtered here. Statuses are the store statuses of lib/order-status.ts.
 */
export const QUEUE_CAP = 1000;

export const PAYMENTS = ["cod", "showroom", "other"] as const;
export const DELIVERIES = ["inside_dhaka", "outside_dhaka", "pickup", "other"] as const;
/** `none` = a COD order nobody has phoned yet. */
export const COD_CALLS = ["none", ...COD_OUTCOMES] as const;
/** Courier filter value for an order to deliver that has no courier yet. */
export const NO_COURIER = "none";
/** `to_send` is no status: the orders of any step whose row has `to_send`. */
export const TABS = ["all", ...STORE_STATUSES, "to_send"] as const;
export type Tab = (typeof TABS)[number];

export type QueueRow = {
  id: string;
  display_id: number;
  created_at: string;
  customer: string | null;
  phone: string | null;
  district: string | null;
  address: string | null;
  items: { title: string; quantity: number }[];
  total: number;
  payment: (typeof PAYMENTS)[number];
  /** Nothing is left to pay (lib/order-paid.ts). */
  paid: boolean;
  /** What came in beyond the total, in taka: the Owner decides what happens with it. */
  paid_too_much: number;
  /** Latest COD call result; null when nobody called (or the order is not COD). */
  cod_call: CodOutcome | null;
  delivery: (typeof DELIVERIES)[number];
  courier: string | null;
  tracking_number: string | null;
  status: StoreStatus;
  /**
   * Products are missing (issue 2169): it was paid without enough stock and nobody has dealt with
   * it yet, or pieces reserved for it are not there and staff did not let it use others.
   */
  stock_short: boolean;
  /**
   * Lines still to pack, as the core fulfilment route takes them; empty once packed. A cancelled
   * parcel's lines are to pack again, but not units a claim wrote off. Not on a cancelled order,
   * or one whose money went back before anything was sent (`refundedBeforeSending`).
   */
  to_pack: { id: string; quantity: number }[];
  /**
   * Goods still have to leave although the status does not say so (issue 2090): lines to pack on
   * an order past New and Paid (the new product of a confirmed exchange or claim, or the rest
   * after a cancelled or partial parcel), or a packed parcel that was not sent on an order past
   * Packed. An exchange that is only being drafted has no line on the order yet, and a product
   * coming back is a packed line, so neither counts.
   */
  to_send: boolean;
  /**
   * A parcel is packed or on its way (not delivered, not cancelled), so there is a label to
   * print whatever the status says: the replacement on a delivered order, for one.
   */
  parcel_waiting: boolean;
};

export type QueueFilters = {
  payment?: (typeof PAYMENTS)[number];
  cod_call?: (typeof COD_CALLS)[number];
  delivery?: (typeof DELIVERIES)[number];
  district?: string;
  /** A courier (code or name, as `courierName` reads it), or NO_COURIER. */
  courier?: string;
};

export const QUEUE_ORDER_FIELDS = [
  "id",
  "display_id",
  "created_at",
  "status",
  "canceled_at",
  "metadata",
  "total",
  "items.id",
  "items.title",
  "items.product_title",
  "items.quantity",
  "items.metadata",
  "items.detail.fulfilled_quantity",
  "items.detail.written_off_quantity",
  "shipping_address.first_name",
  "shipping_address.last_name",
  "shipping_address.phone",
  "shipping_address.address_1",
  "shipping_address.address_2",
  "shipping_address.city",
  "shipping_address.province",
  "shipping_methods.shipping_option_id",
  "payment_collections.payment_sessions.provider_id",
  "fulfillments.metadata",
  "fulfillments.canceled_at",
  "fulfillments.shipped_at",
  "fulfillments.delivered_at",
  "fulfillments.labels.tracking_number",
  "returns.id",
  "returns.status",
  "returns.canceled_at",
];

export type QueueOrder = {
  id: string;
  display_id: number;
  created_at: string | Date;
  status?: string | null;
  canceled_at?: unknown;
  payment_status?: string | null;
  paid?: boolean;
  paid_too_much?: number;
  all_refunded?: boolean;
  fulfillment_status?: string | null;
  metadata?: Record<string, unknown> | null;
  total: number;
  items?: {
    id: string;
    title: string;
    product_title?: string | null;
    quantity: number;
    metadata?: Record<string, unknown> | null;
    detail?: { fulfilled_quantity?: number | null; written_off_quantity?: number | null } | null;
  }[];
  shipping_address?: Record<string, string | null> | null;
  shipping_methods?: { shipping_option_id?: string | null }[];
  payment_collections?: { payment_sessions?: { provider_id: string }[] }[];
  fulfillments?: {
    metadata?: Record<string, unknown> | null;
    canceled_at?: unknown;
    shipped_at?: unknown;
    delivered_at?: unknown;
    labels?: { tracking_number?: string | null }[];
  }[];
  returns?: { id?: string; status?: string | null; canceled_at?: unknown }[] | null;
};

const PAID = new Set(["captured", "partially_refunded", "refunded"]);
/** The statuses that hide a parcel which is packed and not sent yet. */
const PAST_PACKED = new Set<StoreStatus>(["shipped", "delivered", "returns"]);
const DELIVERY_BY_CODE: Record<string, QueueRow["delivery"]> = {
  [DELIVERY_DHAKA]: "inside_dhaka",
  [DELIVERY_OUTSIDE]: "outside_dhaka",
  [STORE_PICKUP]: "pickup",
};

/**
 * All the money went back and no parcel is packed or on its way (issue 2086): such an order is
 * not for "Mark packed", or goods could leave after the refund. Staff cancel it, or pack it from
 * the order page when it has to go out all the same. A part refund does not count: Medusa also
 * says "refunded" when only a part of an advance went back, so `addPaid` runs before this. The
 * replacement of an exchange or claim is never caught: those need a delivered parcel, so their
 * order is not at Paid.
 */
export const refundedBeforeSending = (order: StatusSource & { all_refunded?: boolean }): boolean =>
  order.payment_status === "refunded" &&
  order.all_refunded !== false &&
  getStoreStatus(order) === "paid";

/** The order queue's "Mark packed" names itself with this header on the core fulfilment route. */
export const QUEUE_PACK_HEADER = "x-order-queue";

/**
 * Middleware for `POST /admin/orders/:id/fulfillments`, inside the order's lock: 409 for the
 * queue's "Mark packed" on an order that was refunded before anything was sent. The row on the
 * screen may be older than the refund. Packing from the order page is not touched.
 */
export async function refuseQueuePackOfRefunded(
  req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
) {
  if (!req.headers[QUEUE_PACK_HEADER]) return next();
  const { result } = await getOrderDetailWorkflow(req.scope).run({
    input: {
      order_id: req.params.id!,
      fields: ["id", "canceled_at", "currency_code", "returns.status", "returns.canceled_at"],
    },
  });
  await addPaid(req.scope, [result as PaidOrder]);
  if (!refundedBeforeSending(result as StatusSource)) return next();
  res.status(409).json({
    type: "not_allowed",
    code: "order_refunded",
    message:
      "The money of this order was given back in full. Cancel the order, or pack it from the order page if it has to go out all the same. / " +
      "এই অর্ডারের পুরো টাকা ফেরত দেওয়া হয়েছে। অর্ডারটি বাতিল করুন, অথবা তবুও পাঠাতে হলে অর্ডারের পেজ থেকে প্যাক করুন।",
  });
}

/** One queue row from an order; `optionCodes` maps shipping option id → its type code. */
export function toRow(
  order: QueueOrder,
  optionCodes: Map<string, string>,
  /** Lines whose reserved pieces are not all there (`linesWithoutStock`). */
  withoutStock: ReadonlySet<string> = new Set(),
): QueueRow {
  const a = order.shipping_address ?? {};
  const providers = (order.payment_collections ?? []).flatMap((c) =>
    (c.payment_sessions ?? []).map((s) => s.provider_id),
  );
  const payment = providers.includes(COD_PROVIDER)
    ? "cod"
    : providers.includes(SHOWROOM_PROVIDER)
      ? "showroom"
      : "other";
  const codes = (order.shipping_methods ?? []).map((m) =>
    optionCodes.get(m.shipping_option_id ?? ""),
  );
  const delivery =
    codes.map((c) => DELIVERY_BY_CODE[c ?? ""]).find((d) => d !== undefined) ?? "other";
  const calls = order.metadata?.cod_call;
  const lastCall = Array.isArray(calls) ? (calls.at(-1) as { outcome?: unknown }) : undefined;
  const shipments = (order.fulfillments ?? []).filter((f) => !f.canceled_at);
  const undelivered = shipments.filter((f) => !f.delivered_at);
  const status = getStoreStatus(order);
  // The online-payment fee line (issue 494) is no product: never listed, never packed.
  const products = (order.items ?? []).filter((i) => !paymentFeeOf(i));
  const to_pack =
    status === "cancelled" || refundedBeforeSending(order)
      ? []
      : products
          .map((i) => ({
            id: i.id,
            quantity:
              Number(i.quantity) -
              Number(i.detail?.fulfilled_quantity ?? 0) -
              Number(i.detail?.written_off_quantity ?? 0),
          }))
          .filter((i) => i.quantity > 0);
  const to_send =
    (to_pack.length > 0 && status !== "new" && status !== "paid") ||
    (PAST_PACKED.has(status) && undelivered.some((f) => !f.shipped_at));
  // Courier and number of the parcel that is still work, not of the delivered original: a
  // replacement still to send has none yet (filter "no courier yet").
  const current = to_send || undelivered.length > 0 ? undelivered : shipments;
  return {
    id: order.id,
    display_id: order.display_id,
    created_at: new Date(order.created_at).toISOString(),
    customer: [a.first_name, a.last_name].filter(Boolean).join(" ") || null,
    phone: a.phone || null,
    district: delivery === "pickup" ? null : a.city || null,
    address:
      delivery === "pickup"
        ? null
        : [a.address_1, a.address_2, a.city, a.province].filter(Boolean).join(", ") || null,
    items: products.map((i) => ({
      title: i.product_title ?? i.title,
      quantity: Number(i.quantity),
    })),
    total: Number(order.total),
    payment,
    paid: order.paid ?? PAID.has(order.payment_status ?? ""),
    paid_too_much: order.paid_too_much ?? 0,
    cod_call:
      payment === "cod" && COD_OUTCOMES.includes(lastCall?.outcome as CodOutcome)
        ? (lastCall!.outcome as CodOutcome)
        : null,
    delivery,
    courier: current.map((f) => courierName(f.metadata?.courier)).find(Boolean) ?? null,
    tracking_number:
      current.flatMap((f) => f.labels ?? []).find((l) => l.tracking_number)?.tracking_number ??
      null,
    status,
    stock_short:
      status !== "cancelled" &&
      (openStockShort(order.metadata).length > 0 ||
        (!order.metadata?.[USE_RESERVED] && products.some((i) => withoutStock.has(i.id)))),
    to_pack,
    to_send,
    parcel_waiting: status !== "cancelled" && undelivered.length > 0,
  };
}

/** Every filter but the status tab (tab counts are shown for the other filters' result). */
export function matchesFilters(row: QueueRow, f: QueueFilters): boolean {
  if (f.payment && row.payment !== f.payment) return false;
  if (f.delivery && row.delivery !== f.delivery) return false;
  if (f.district && row.district !== f.district) return false;
  if (f.cod_call) {
    if (row.payment !== "cod") return false;
    if ((row.cod_call ?? "none") !== f.cod_call) return false;
  }
  if (f.courier) {
    // A pickup order never gets a courier, so it is not "none yet" either.
    if (row.delivery === "pickup") return false;
    const want = f.courier === NO_COURIER ? null : courierName(f.courier);
    if (row.courier !== want) return false;
  }
  return true;
}

export const inTab = (row: QueueRow, tab: Tab): boolean =>
  tab === "all" || (tab === "to_send" ? row.to_send : row.status === tab);

export function tabCounts(rows: QueueRow[]): Record<Tab, number> {
  return Object.fromEntries(TABS.map((t) => [t, rows.filter((r) => inTab(r, t)).length])) as Record<
    Tab,
    number
  >;
}

/** A day (YYYY-MM-DD) in Dhaka time as an instant; `end` gives the start of the next day. */
export function dhakaDay(day: string | undefined, end = false): Date | null {
  if (!day || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  const start = new Date(`${day}T00:00:00+06:00`);
  if (Number.isNaN(start.getTime())) return null;
  return end ? new Date(start.getTime() + 24 * 60 * 60 * 1000) : start;
}

/** Longest date range (days, both ends included) for staff without `customers.export`. */
export const QUEUE_RANGE_DAYS = 31;

const DAY_MS = 24 * 60 * 60 * 1000;
/** YYYY-MM-DD of an instant in Dhaka (UTC+6, no daylight saving). */
const dhakaDate = (at: Date) =>
  new Date(at.getTime() + 6 * 60 * 60 * 1000).toISOString().slice(0, 10);
const shiftDay = (day: string, days: number) =>
  new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);

/**
 * The date range a role without `customers.export` gets (security review M1): never more than
 * QUEUE_RANGE_DAYS days, so the queue cannot be read out in bulk by widening the dates. It ends
 * at `to`; without `to`, at the end of a range starting at `from`, or today. A `from` further
 * back than the range allows is moved forward.
 */
export function limitRange(
  range: { from?: string; to?: string },
  now = new Date(),
): { from: string; to: string } {
  const today = dhakaDate(now);
  const span = QUEUE_RANGE_DAYS - 1;
  const fromEnd = range.from ? shiftDay(range.from, span) : today;
  const to = range.to ?? (fromEnd < today ? fromEnd : today);
  const earliest = shiftDay(to, -span);
  return { from: range.from && range.from > earliest ? range.from : earliest, to };
}

/** The newest orders placed in the date range (Dhaka days, both included), as queue rows. */
export async function loadQueue(
  container: MedusaContainer,
  range: { from?: string; to?: string },
): Promise<{ rows: QueueRow[]; capped: boolean }> {
  const from = dhakaDay(range.from);
  const to = dhakaDay(range.to, true);
  const created = { ...(from && { $gte: from }), ...(to && { $lt: to }) };
  const { result } = await getOrdersListWorkflow(container).run({
    input: {
      fields: QUEUE_ORDER_FIELDS,
      variables: {
        filters: { is_draft_order: false, ...((from || to) && { created_at: created }) },
        order: { created_at: "DESC" },
        skip: 0,
        take: QUEUE_CAP,
      },
    },
  });
  const { rows: orders, metadata } = result as unknown as {
    rows: QueueOrder[];
    metadata: { count: number };
  };
  const options = await container
    .resolve(Modules.FULFILLMENT)
    .listShippingOptions({}, { relations: ["type"], take: null });
  const codes = new Map(options.map((o) => [o.id, o.type?.code ?? ""]));
  // Medusa can keep "partially received" after the last product arrived (issue 1900): a return
  // that is over must not hold its order in the Returns tab.
  const partly = orders.flatMap((o) =>
    (o.returns ?? []).filter((r) => r.status === "partially_received").map((r) => r.id!),
  );
  await addPaid(container, orders);
  const over = await overReturns(container, partly);
  const withoutStock = await linesWithoutStock(container);
  const rows = orders.map((o) =>
    toRow({ ...o, returns: o.returns?.filter((r) => !over.has(r.id!)) }, codes, withoutStock),
  );
  return { rows, capped: metadata.count > orders.length };
}

/** Starts with a character a spreadsheet would run as a formula. */
const FORMULA = /^[=+\-@\t\r]/;
export const csvCell = (value: string | number | null) => {
  const raw = value === null ? "" : String(value);
  const v = typeof value === "string" && FORMULA.test(raw) ? `'${raw}` : raw;
  return /[",\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
};

/** "2026-12-10 14:05" in Dhaka time: sorts as text and reads the same in any spreadsheet. */
export const dhakaTime = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Asia/Dhaka",
  dateStyle: "short",
  timeStyle: "short",
});

export const CSV_HEADER = [
  "Order",
  "Date",
  "Status",
  "Customer",
  "Phone",
  "District",
  "Address",
  "Items",
  "Total",
  "Payment",
  "Paid",
  "COD call",
  "Delivery",
  "Courier",
  "Tracking number",
];

/** The rows as CSV (UTF-8 with BOM, so Excel reads Bangla names). Text cells cannot be formulas. */
export function queueCsv(rows: QueueRow[]): string {
  const lines = rows.map((r) =>
    [
      realOrderNumber(r.display_id) ?? "",
      dhakaTime.format(new Date(r.created_at)),
      r.status,
      r.customer,
      r.phone,
      r.district,
      r.address,
      r.items.map((i) => `${i.quantity} x ${i.title}`).join("; "),
      r.total,
      r.payment,
      r.paid_too_much ? `too much: ${r.paid_too_much}` : r.paid ? "yes" : "no",
      r.cod_call,
      r.delivery,
      r.courier,
      r.tracking_number,
    ]
      .map(csvCell)
      .join(","),
  );
  return "﻿" + [CSV_HEADER.join(","), ...lines].join("\r\n") + "\r\n";
}
