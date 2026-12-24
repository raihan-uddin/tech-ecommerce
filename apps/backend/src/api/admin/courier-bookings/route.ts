import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { z } from "@medusajs/framework/zod";
import { auditActor } from "../../../lib/audit/actor";
import { bookMany } from "../../../lib/courier-api/booking";
import { CourierDestination } from "../orders/[id]/fulfillments/[fulfillment_id]/courier-booking/route";

export const BULK_BOOKING_MAX = 50;

export const CourierBulkBody = z
  .object({
    courier: z.string().trim().min(1).max(40),
    sandbox: z.boolean().optional(),
    parcels: z
      .array(
        z
          .object({
            order_id: z.string().max(64),
            fulfillment_id: z.string().max(64),
            destination: CourierDestination.optional(),
          })
          .strict(),
      )
      .min(1)
      .max(BULK_BOOKING_MAX)
      .refine((p) => new Set(p.map((x) => x.fulfillment_id)).size === p.length, {
        message: "each parcel once",
      }),
  })
  .strict();

/**
 * POST /admin/courier-bookings {courier, parcels: [{order_id, fulfillment_id}]}
 * (`orders.fulfil`, at every parcel's own location): books up to 50 packed parcels with one
 * courier, each exactly as the single booking route does. Always 200 with one result per parcel
 * (`ok`, then `booking` or `message`), so one refused parcel never hides the others. `unclear: true`
 * beside a message: the courier gave no clear answer and may have the parcel. Each booking is
 * audited on its own (`courier.book`).
 */
export async function POST(
  req: MedusaRequest<z.infer<typeof CourierBulkBody>>,
  res: MedusaResponse,
) {
  const results = await bookMany(req.scope, {
    courier: req.validatedBody.courier,
    sandbox: req.validatedBody.sandbox,
    parcels: req.validatedBody.parcels,
    actor: auditActor(req),
  });
  res.json({ results });
}
