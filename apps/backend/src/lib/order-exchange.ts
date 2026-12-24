import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { trackingTemplates } from "./couriers";
import { fulfilmentType } from "./email/order-emails";
import { receivedUnits } from "./order-return";
import { shipmentView, type ShipmentView } from "./shipments";

/**
 * The accepted exchanges of an order, for the customer (issue 2098): the replacement, the product
 * to return and the replacement's own parcels. A claim that staff answer with another product has
 * the same rows in Medusa and is shown the same way. Drafts and cancelled ones stay inside.
 */

type Unit = { item_id: string; title: string; quantity: number };

export type OrderExchange = {
  order_id: string;
  type: "exchange" | "claim";
  begun_at: string;
  replacement: Unit[];
  to_return: (Unit & { received: number })[];
  shipping_methods: { id?: string; shipping_option_id?: string | null }[];
};

type LineRow = {
  item_id: string;
  quantity: unknown;
  is_additional_item?: boolean | null;
  item?: { title?: string | null; product_title?: string | null } | null;
};
type Row = {
  id: string;
  order_id: string;
  type?: string;
  created_at: string | Date;
  additional_items?: (LineRow | null)[] | null;
  shipping_methods?: ({ id?: string; shipping_option_id?: string | null } | null)[] | null;
  return?: { id: string; canceled_at?: unknown; items?: (LineRow | null)[] | null } | null;
};

const LINE = ["item_id", "quantity", "item.title", "item.product_title"];
const FIELDS = [
  "id",
  "order_id",
  "created_at",
  "shipping_methods.id",
  "shipping_methods.shipping_option_id",
  "return.id",
  "return.canceled_at",
  ...LINE.flatMap((f) => [`additional_items.${f}`, `return.items.${f}`]),
];

/** The accepted exchanges of these orders, newest first. */
export async function orderExchanges(
  container: MedusaContainer,
  orderIds: string[],
): Promise<OrderExchange[]> {
  const query = container.resolve(ContainerRegistrationKeys.QUERY);
  const filters = { order_id: orderIds, canceled_at: null };
  const [exchanges, claims] = await Promise.all([
    query.graph({ entity: "order_exchange", fields: FIELDS, filters }),
    query.graph({
      entity: "order_claim",
      fields: [...FIELDS, "type", "additional_items.is_additional_item"],
      filters: { ...filters, type: "replace" },
    }),
  ]);
  const rows = [
    ...(exchanges.data as unknown as Row[]).map((r) => ({ ...r, type: "exchange" as const })),
    ...(claims.data as unknown as Row[]).map((r) => ({ ...r, type: "claim" as const })),
  ];
  if (!rows.length) return [];
  // Medusa keeps no "accepted" on the exchange itself: its change of the order is confirmed.
  const changes = await container
    .resolve(Modules.ORDER)
    .listOrderChanges({ order_id: orderIds, status: "confirmed" } as object, {
      select: ["id", "exchange_id", "claim_id"],
      take: null,
    });
  const accepted = new Set(changes.flatMap((c) => [c.exchange_id, c.claim_id]));
  const shown = rows.filter((r) => accepted.has(r.id));
  const received = await receivedUnits(
    container,
    shown.flatMap((r) => (r.return ? [r.return.id] : [])),
  );
  const unit = (i: LineRow): Unit => ({
    item_id: i.item_id,
    title: i.item?.product_title ?? i.item?.title ?? "",
    quantity: Number(i.quantity),
  });
  const lines = (list?: (LineRow | null)[] | null) => (list ?? []).filter((i) => i !== null);
  return shown
    .map((r) => ({
      order_id: r.order_id,
      type: r.type,
      begun_at: new Date(r.created_at).toISOString(),
      replacement: lines(r.additional_items)
        .filter((i) => i.is_additional_item !== false)
        .map(unit),
      to_return: r.return?.canceled_at
        ? []
        : lines(r.return?.items).map((i) => ({
            ...unit(i),
            received: received.get(`${r.return!.id}:${i.item_id}`) ?? 0,
          })),
      shipping_methods: (r.shipping_methods ?? []).filter((m) => m !== null),
    }))
    .sort((a, b) => b.begun_at.localeCompare(a.begun_at));
}

type Parcel = Parameters<typeof shipmentView>[0] & {
  items?: ({ line_item_id?: string | null; quantity?: unknown } | null)[] | null;
};

const linesOf = (f: Parcel) => (f.items ?? []).flatMap((i) => (i?.line_item_id ? [i] : []));

/** Whether a parcel carries replacements and nothing else: it is not a step of the first delivery. */
export function onlyReplacements(f: Parcel, exchanges: Pick<OrderExchange, "replacement">[]) {
  const replacements = new Set(exchanges.flatMap((e) => e.replacement.map((i) => i.item_id)));
  const lines = linesOf(f);
  return lines.length > 0 && lines.every((i) => replacements.has(i.line_item_id!));
}

export type ExchangeView = {
  type: OrderExchange["type"];
  begun_at: string;
  replacement: { item_id?: string; title?: string; quantity: number }[];
  to_return: { item_id?: string; title?: string; quantity: number; received: number }[];
  /** The replacement's parcels that left the shop or were handed over at the showroom. */
  parcels: ShipmentView[];
  /** Units that are in none of them, and whether they wait at the showroom for the customer. */
  waiting: number;
  pickup: boolean;
  pickup_ready: boolean;
};

/**
 * What the tracking answers say about them. `names` off for the guest lookup: an order number and
 * a phone number are not enough to read which products somebody bought.
 */
export async function exchangeViews(
  container: MedusaContainer,
  order: { metadata: Record<string, unknown> | null; fulfillments?: Parcel[] },
  exchanges: OrderExchange[],
  names: boolean,
): Promise<ExchangeView[]> {
  if (!exchanges.length) return [];
  const templates = await trackingTemplates(container);
  const gone = (order.fulfillments ?? []).filter(
    (f) => !f.canceled_at && (f.shipped_at || f.delivered_at),
  );
  const readyAt = (order.metadata?.pickup_ready as { at?: unknown } | undefined)?.at;
  return Promise.all(
    exchanges.map(async (e) => {
      const ids = new Set(e.replacement.map((i) => i.item_id));
      const units = (f: Parcel) =>
        linesOf(f)
          .filter((i) => ids.has(i.line_item_id!))
          .reduce((n, i) => n + Number(i.quantity), 0);
      const parcels = gone.filter((f) => units(f) > 0);
      const all = e.replacement.reduce((n, i) => n + i.quantity, 0);
      const pickup = (await fulfilmentType(container, e)) === "pickup";
      const shown = <T extends Unit>({ item_id, title, ...rest }: T) =>
        names ? { item_id, title, ...rest } : rest;
      return {
        type: e.type,
        begun_at: e.begun_at,
        replacement: e.replacement.map(shown),
        to_return: e.to_return.map(shown),
        parcels: parcels.map((f) => shipmentView(f, templates)),
        waiting: Math.max(0, all - parcels.reduce((n, f) => n + units(f), 0)),
        pickup,
        // "Ready" is kept once per order: only one said after the exchange began is about it.
        pickup_ready: pickup && typeof readyAt === "string" && readyAt > e.begun_at,
      };
    }),
  );
}
