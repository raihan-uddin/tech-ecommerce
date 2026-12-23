import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { z } from "@medusajs/framework/zod";
import { normalizeBdMobile } from "../../../../lib/bd-mobile";
import { orderCancelToken } from "../../../../lib/order-access";
import {
  lookupInput,
  TRACKING_FIELDS,
  trackingView,
  type TrackingOrderRow,
} from "../../../../lib/order-tracking";

/** Loose on purpose: a value that cannot match gets the same 404 as a wrong one. */
export const OrderLookupBody = z.object({
  display_id: z.union([z.string().max(20), z.number()]),
  phone: z.string().max(40),
});

/** Only recent orders can be looked up: an old order number + phone pair stops working. */
export const LOOKUP_MAX_AGE_DAYS = 60;

type Row = TrackingOrderRow & {
  created_at: string | Date;
  updated_at: string | Date;
  shipping_address?: { phone?: string | null } | null;
};

/**
 * POST /store/orders/lookup {display_id, phone} (#710): a guest's order status and courier
 * tracking, by order number + the phone given at checkout. Rate-limited in middlewares.ts.
 *
 * - One answer for every failure (unknown number, wrong phone, unusable input, an order older
 *   than LOOKUP_MAX_AGE_DAYS, a draft order): 404, so the route does not tell which order
 *   numbers exist.
 * - No personal data: status, courier, tracking number and link, dates. No name, address, email
 *   or items. The order id only while the guest may still cancel it (`cancel`, issue 1554).
 */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  res.setHeader("Cache-Control", "no-store");
  const { displayId, phone } = lookupInput(req.validatedBody);
  let order: Row | undefined;
  if (displayId && phone) {
    const { data } = await req.scope.resolve(ContainerRegistrationKeys.QUERY).graph({
      entity: "order",
      fields: [...TRACKING_FIELDS, "created_at", "updated_at", "shipping_address.phone"],
      // The generated filter type takes display_id as text; the column is an integer.
      filters: {
        display_id: displayId as unknown as string,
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
  const view = await trackingView(req.scope, order);
  res.json({
    order: {
      ...view,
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
