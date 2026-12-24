import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { z } from "@medusajs/framework/zod";
import { auditActor } from "../../../../../lib/audit/actor";
import { withOrderMetadataLock } from "../../../../../lib/order-metadata";
import { dhakaToday, isCalendarDay } from "../../../../../lib/order-tracking";
import { updateOrderTrackingWorkflow } from "../../../../../workflows/orders/update-tracking";

/** An estimated delivery day: a real Dhaka calendar day, today or later; null clears it. */
const eta = z
  .string()
  .trim()
  .refine(isCalendarDay, "Use a date as YYYY-MM-DD.")
  .refine((d) => d >= dhakaToday(), "The estimated delivery date cannot be in the past.")
  .nullable();

export const OrderTrackingBody = z
  .object({
    packed: z.boolean().optional(),
    // Not `z.literal`: Medusa replaces its message with a general one.
    out_for_delivery: z
      .custom<false>(
        (v) => v === false,
        'Enter "Out for delivery" on the parcel itself, not on the order.',
      )
      .optional(),
    eta: eta.optional(),
  })
  .strict()
  .refine((b) => Object.keys(b).length > 0, "Send packed, out_for_delivery or eta.");

/**
 * POST /admin/orders/:id/tracking {packed?, out_for_delivery?, eta?} (`orders.fulfil`, issue 789):
 * the order's delivery milestones in `metadata.tracking`. `true` sets the time on the server
 * (kept when already set), `false` clears it; `eta` is a Dhaka day, today or later, or null.
 * `out_for_delivery` can only be cleared (an older order's mark): it is entered on the parcel now
 * (POST …/fulfillments/:fulfillment_id/events, issue 483).
 * One change at a time per order (a lock); refused on a cancelled or delivered order and on a
 * store pickup; audited as
 * `order.tracking` with the milestone fields only. Customers see the times and the ETA on their
 * order and the tracking page, never who set them.
 */
export async function POST(
  req: MedusaRequest<z.infer<typeof OrderTrackingBody>>,
  res: MedusaResponse,
) {
  const orderId = req.params.id!;
  const { result } = await withOrderMetadataLock(req.scope, orderId, () =>
    updateOrderTrackingWorkflow(req.scope).run({
      input: { order_id: orderId, ...req.validatedBody, actor: auditActor(req) },
    }),
  );
  res.json({ order_id: result.order_id, tracking: result.after });
}
