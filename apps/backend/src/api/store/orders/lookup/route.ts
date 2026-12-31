import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { z } from "@medusajs/framework/zod";
import { normalizeBdMobile } from "../../../../lib/bd-mobile";
import { orderCancelToken } from "../../../../lib/order-access";
import { exchangeViews, orderExchanges } from "../../../../lib/order-exchange";
import { orderReturnStates } from "../../../../lib/order-return";
import {
  lookupInput,
  TRACKING_FIELDS,
  trackingSpellings,
  trackingView,
  type TrackingOrderRow,
} from "../../../../lib/order-tracking";

/** Loose on purpose: a value that cannot match gets the same 404 as a wrong one. */
export const OrderLookupBody = z.object({
  display_id: z.union([z.string().max(20), z.number()]).optional(),
  tracking_number: z.string().max(80).optional(),
  phone: z.string().max(40),
});

/** Only recent orders can be looked up: an old order number + phone pair stops working. */
export const LOOKUP_MAX_AGE_DAYS = 60;

type Row = TrackingOrderRow & {
  customer_id: string | null;
  created_at: string | Date;
  updated_at: string | Date;
};

/** An id no order has: the filter for a tracking number that matched no parcel. */
const NO_ORDER = "-";

/**
 * POST /store/orders/lookup {display_id | tracking_number, phone} (#710, issue 505): a guest's
 * order status and courier tracking, by order number, or the courier's tracking number of one
 * of its parcels, + the phone given at checkout. Rate-limited in middlewares.ts. The answer is
 * documented in docs/architecture/tracking-feed.md.
 *
 * - One answer for every failure (unknown number, wrong phone, unusable input, an order older
 *   than LOOKUP_MAX_AGE_DAYS, a draft order): 404, so the route does not tell which order
 *   numbers exist.
 * - The same queries for every failure too (issue 1619): the phone is checked on a query that
 *   also runs when the number matched nothing, and the order is only read in full once the
 *   phone matches. So the response time does not show that a number belongs to this shop.
 * - A tracking number in other letter case is found too; the phone has to match all the same.
 * - No personal data: status, courier, tracking number and link, dates, how a return stands. No
 *   name, address, email or items. The order id only while the guest may still cancel it
 *   (`cancel`, issue 1554).
 */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  res.setHeader("Cache-Control", "no-store");
  const { displayId, trackingNumber, phone } = lookupInput(req.validatedBody);
  const query = req.scope.resolve(ContainerRegistrationKeys.QUERY);
  let order: Row | undefined;
  if (phone && (displayId || trackingNumber)) {
    let orderIds: string[] = [];
    if (trackingNumber) {
      const { data } = await query.graph({
        entity: "fulfillment",
        fields: ["id", "order.id", "labels.tracking_number"],
        filters: {
          labels: { tracking_number: trackingSpellings(trackingNumber) },
          // The number of a parcel that came back or got lost still opens its order (issue 1965).
          $or: [{ canceled_at: null }, { shipped_at: { $ne: null } }],
        },
      });
      const parcels = data as unknown as {
        order?: { id: string } | null;
        labels?: { tracking_number: string }[];
      }[];
      // The number exactly as typed first, should one customer have both spellings.
      const exact = (p: (typeof parcels)[number]) =>
        Number(!!p.labels?.some((l) => l.tracking_number === trackingNumber));
      orderIds = parcels
        .sort((a, b) => exact(b) - exact(a))
        .map((p) => p.order?.id)
        .filter((id): id is string => !!id);
    }
    const { data: candidates } = await query.graph({
      entity: "order",
      fields: ["id", "shipping_address.phone"],
      filters: {
        // The generated filter type takes display_id as text; the column is an integer.
        ...(displayId
          ? { display_id: displayId as unknown as string }
          : { id: orderIds.length ? orderIds : [NO_ORDER] }),
        is_draft_order: false,
        created_at: { $gte: new Date(Date.now() - LOOKUP_MAX_AGE_DAYS * 86_400_000) },
      },
    });
    // Letter case or a number two couriers gave out: only the phone opens an order.
    const [match] = (
      candidates as unknown as { id: string; shipping_address?: { phone?: string | null } | null }[]
    )
      .filter((o) => normalizeBdMobile(o.shipping_address?.phone ?? "") === phone)
      .sort((a, b) => orderIds.indexOf(a.id) - orderIds.indexOf(b.id));
    if (match) {
      const { data } = await query.graph({
        entity: "order",
        fields: [...TRACKING_FIELDS, "customer_id", "created_at", "updated_at"],
        filters: { id: match.id },
      });
      order = (data as unknown as Row[])[0];
    }
  }
  if (!order) {
    res.status(404).json({ type: "not_found", message: "Order not found" });
    return;
  }
  const ready = (order.metadata?.pickup_ready as { at?: unknown } | undefined)?.at;
  const accepted = await orderExchanges(req.scope, [order.id]);
  const [view, returns, exchanges] = await Promise.all([
    trackingView(req.scope, order, accepted),
    orderReturnStates(req.scope, order),
    exchangeViews(req.scope, order, accepted, false),
  ]);
  res.json({
    order: {
      ...view,
      returns,
      exchanges,
      placed_at: new Date(order.created_at).toISOString(),
      pickup_ready_at: typeof ready === "string" ? ready : null,
      // Guest self-cancel (issue 1554): while it can be cancelled, the order id and a 30-minute
      // token that only cancels it (POST /store/orders/:id/cancel). The id alone opens nothing:
      // core GET /store/orders/:id answers only the customer or the checkout token (L3).
      cancel: view.can_cancel
        ? { order_id: order.id, token: orderCancelToken(order.id, order.updated_at) }
        : null,
    },
  });
}
