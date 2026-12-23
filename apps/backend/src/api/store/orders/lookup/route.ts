import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { z } from "@medusajs/framework/zod";
import { normalizeBdMobile } from "../../../../lib/bd-mobile";
import {
  lookupInput,
  TRACKING_FIELDS,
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
  created_at: string | Date;
  shipping_address?: { phone?: string | null } | null;
};

/**
 * POST /store/orders/lookup {display_id | tracking_number, phone} (#710, issue 505): a guest's
 * order status and courier tracking, by order number, or the courier's tracking number of one
 * of its parcels, + the phone given at checkout. Rate-limited in middlewares.ts. The answer is
 * documented in docs/architecture/tracking-feed.md.
 *
 * - One answer for every failure (unknown number, wrong phone, unusable input, an order older
 *   than LOOKUP_MAX_AGE_DAYS, a draft order): 404, so the route does not tell which order
 *   numbers exist.
 * - No personal data: status, courier, tracking number and link, dates. No name, address, email
 *   or items, and **no order id** (core `GET /store/orders/:id` answers anyone who has the id).
 */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  res.setHeader("Cache-Control", "no-store");
  const { displayId, trackingNumber, phone } = lookupInput(req.validatedBody);
  const query = req.scope.resolve(ContainerRegistrationKeys.QUERY);
  let order: Row | undefined;
  let orderIds: string[] = [];
  if (trackingNumber && phone) {
    const { data } = await query.graph({
      entity: "fulfillment",
      fields: ["id", "order.id"],
      filters: { labels: { tracking_number: trackingNumber }, canceled_at: null },
    });
    orderIds = (data as unknown as { order?: { id: string } | null }[])
      .map((f) => f.order?.id)
      .filter((id): id is string => !!id);
  }
  if (phone && (displayId || orderIds.length)) {
    const { data } = await query.graph({
      entity: "order",
      fields: [...TRACKING_FIELDS, "created_at", "shipping_address.phone"],
      filters: {
        // The generated filter type takes display_id as text; the column is an integer.
        ...(displayId ? { display_id: displayId as unknown as string } : { id: orderIds }),
        is_draft_order: false,
        created_at: { $gte: new Date(Date.now() - LOOKUP_MAX_AGE_DAYS * 86_400_000) },
      },
    });
    order = (data as unknown as Row[]).find(
      (o) => normalizeBdMobile(o.shipping_address?.phone ?? "") === phone,
    );
  }
  if (!order) {
    res.status(404).json({ type: "not_found", message: "Order not found" });
    return;
  }
  const ready = (order.metadata?.pickup_ready as { at?: unknown } | undefined)?.at;
  res.json({
    order: {
      ...(await trackingView(req.scope, order)),
      placed_at: new Date(order.created_at).toISOString(),
      pickup_ready_at: typeof ready === "string" ? ready : null,
    },
  });
}
