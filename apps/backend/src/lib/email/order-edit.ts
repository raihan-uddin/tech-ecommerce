import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import {
  PARCEL_COD_FIELDS,
  parcelCod,
  uncollectedCod,
  withCashAnswers,
  type OrderRow as BookingOrder,
} from "../courier-api/booking";
import { COD_PROVIDER } from "../seed-store";
import { paymentFeeOf } from "../settings/schemas";

/** One line of "what changed": `before` null = added, `after` null = taken out. */
export type LineChange = {
  title: string;
  quantity: { before: number | null; after: number | null };
  /** Per piece; only when it changed on a line that stayed. */
  price?: { before: number; after: number };
};

export type OrderEdit = {
  changes: LineChange[];
  total_changed: boolean;
  /** What is still to pay now; below 0 = paid more than the total. null = not certain. */
  to_pay: number | null;
  /** More than one parcel: each brings its own part of the amount. */
  parcels: number;
};

/** A line at one version of the order. */
export type VersionLine = {
  item_id: string;
  version: number;
  quantity: unknown;
  unit_price?: unknown;
  item?: {
    title: string;
    product_title?: string | null;
    variant_title?: string | null;
    unit_price?: unknown;
    metadata?: Record<string, unknown> | null;
  } | null;
};

/** What Medusa names the only variant of a product without options: it says nothing. */
export const NO_VARIANT = new Set(["Default", "Default variant"]);

export const lineTitle = (i: {
  title: string;
  product_title?: string | null;
  variant_title?: string | null;
}) =>
  [
    i.product_title ?? i.title,
    i.variant_title && !NO_VARIANT.has(i.variant_title) ? i.variant_title : null,
  ]
    .filter(Boolean)
    .join(" · ");

/** The lines that differ between two versions. The payment fee is a totals line, not a product. */
export function lineChanges(before: VersionLine[], after: VersionLine[]): LineChange[] {
  const price = (l: VersionLine) => Number(l.unit_price ?? l.item?.unit_price);
  const changes: LineChange[] = [];
  for (const id of new Set([...before, ...after].map((l) => l.item_id))) {
    const was = before.find((l) => l.item_id === id);
    const now = after.find((l) => l.item_id === id);
    const item = (now ?? was)!.item;
    if (!item || paymentFeeOf(item)) continue;
    const quantity = {
      before: was ? Number(was.quantity) : null,
      after: now ? Number(now.quantity) : null,
    };
    const repriced = was && now && price(was) !== price(now);
    if (quantity.before === quantity.after && !repriced) continue;
    changes.push({
      title: lineTitle(item),
      quantity,
      ...(repriced && { price: { before: price(was), after: price(now) } }),
    });
  }
  return changes;
}

/** An exchange (not cancelled) is on the order: what is still to pay is not known (issue 2072). */
export async function hasExchange(container: MedusaContainer, orderId: string): Promise<boolean> {
  // `order_id` is a real column but missing from the filter's type.
  const filters = { order_id: orderId } as Record<string, unknown>;
  const rows = await container
    .resolve(Modules.ORDER)
    .listOrderExchanges(filters, { select: ["id", "canceled_at"] });
  return rows.some((e) => !e.canceled_at);
}

/** What the customer still has to pay, or null when our records do not say. */
export function stillToPay(order: BookingOrder): number | null {
  const balance = Math.round(Number(order.summary?.pending_difference ?? NaN));
  if (Number.isNaN(balance)) return null;
  const payments = (order.payment_collections ?? []).flatMap((c) => c.payments ?? []);
  if (!payments.some((p) => p.provider_id === COD_PROVIDER)) {
    // The balance does not show a refund.
    return payments.some((p) => p.refunds?.length) ? null : balance;
  }
  const parcels = (order.fulfillments ?? []).filter((f) => !f.canceled_at);
  return uncollectedCod(order) === null || parcels.some((f) => parcelCod(order, f) === null)
    ? null
    : balance;
}

/** What the edit that made this `version` of the order changed, and what is to be paid now. */
export async function orderEdit(
  container: MedusaContainer,
  orderId: string,
  version: number,
): Promise<OrderEdit> {
  const orders = container.resolve(Modules.ORDER) as unknown as {
    listOrderItems(filters: object, config: object): Promise<VersionLine[]>;
    listOrderSummaries(
      filters: object,
      config: object,
    ): Promise<{ version: number; totals: { current_order_total?: unknown } }[]>;
  };
  const both = { order_id: orderId, version: [version - 1, version] };
  const [lines, totals, { data }, exchange] = await Promise.all([
    orders.listOrderItems(both, { relations: ["item"], take: null }),
    orders.listOrderSummaries(both, { take: null }),
    container.resolve(ContainerRegistrationKeys.QUERY).graph({
      entity: "order",
      fields: PARCEL_COD_FIELDS,
      filters: { id: orderId },
    }),
    hasExchange(container, orderId),
  ]);
  const [order] = await withCashAnswers(container, data as unknown as BookingOrder[]);
  const at = (v: number) => lines.filter((l) => l.version === v);
  const total = (v: number) =>
    Math.round(Number(totals.find((s) => s.version === v)?.totals.current_order_total));
  return {
    changes: lineChanges(at(version - 1), at(version)),
    total_changed: total(version - 1) !== total(version),
    to_pay: exchange ? null : stillToPay(order),
    parcels: (order.fulfillments ?? []).filter((f) => !f.canceled_at).length,
  };
}
