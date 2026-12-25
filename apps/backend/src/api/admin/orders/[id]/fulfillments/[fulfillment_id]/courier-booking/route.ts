import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { z } from "@medusajs/framework/zod";
import { auditActor } from "../../../../../../../lib/audit/actor";
import { bookFulfilment, withBookingLock } from "../../../../../../../lib/courier-api/booking";
import { CourierError } from "../../../../../../../lib/courier-api/provider";

/** Where the parcel goes in the courier's own names, for a courier that asks for it (eCourier). */
export const CourierDestination = z
  .record(z.string().max(20), z.string().trim().min(1).max(60))
  .refine((d) => Object.keys(d).length <= 6, { message: "at most 6 fields" });

export const CourierBookingBody = z
  .object({
    courier: z.string().trim().min(1).max(40),
    checked: z.boolean().optional(),
    destination: CourierDestination.optional(),
    /** The mode the button showed: 400 when the courier was switched since. */
    sandbox: z.boolean().optional(),
  })
  .strict();

/**
 * POST /admin/orders/:id/fulfillments/:fulfillment_id/courier-booking {courier}
 * (`orders.fulfil`): books the packed parcel with the courier's API and marks it shipped with the
 * courier's tracking number. Only for a courier switched on under Settings → Integrations;
 * otherwise 400 and staff use the manual form. A courier that needs the destination in its own
 * names (`destination` on GET /admin/couriers) gets it as `destination: {city, …}`; 400 without. A courier-side failure answers 422 with the
 * courier's reason, and nothing is marked shipped. Audited (names and ids only).
 *
 * If the courier gave no clear answer, the parcel may exist on its side: the next call is refused
 * (400, with the reference to look up) until staff send `checked: true` after looking on the
 * courier portal (audited as `courier.book_again`).
 *
 * The locks (the order's, then the parcel's) are held for the whole call: a Redis lock renews
 * its 60 s lease while the job runs (the courier timeout is 15 s), and the in-memory lock
 * used without Redis does not expire.
 */
export async function POST(
  req: MedusaRequest<z.infer<typeof CourierBookingBody>>,
  res: MedusaResponse,
) {
  const ids = { orderId: req.params.id!, fulfillmentId: req.params.fulfillment_id! };
  try {
    const booking = await withBookingLock(req.scope, ids, () =>
      bookFulfilment(req.scope, {
        ...ids,
        courier: req.validatedBody.courier,
        checked: req.validatedBody.checked,
        destination: req.validatedBody.destination,
        sandbox: req.validatedBody.sandbox,
        actor: auditActor(req),
      }),
    );
    res.json({ booking });
  } catch (err) {
    if (!(err instanceof CourierError)) throw err;
    res.status(422).json({ type: "courier_error", message: err.message });
  }
}
