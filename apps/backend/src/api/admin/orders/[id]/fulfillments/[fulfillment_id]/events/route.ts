import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { MedusaError } from "@medusajs/framework/utils";
import { z } from "@medusajs/framework/zod";
import { auditActor } from "../../../../../../../lib/audit/actor";
import { addParcelEvent } from "../../../../../../../lib/parcel-events";
import {
  MAX_BRANCH,
  MAX_NOTE,
  STAFF_EVENT_STATUSES,
} from "../../../../../../../modules/shipping/models/shipment-event";

/** Trimmed; an empty field is no value. */
const text = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => v || null);

export const ParcelEventBody = z
  .object({
    key: z.uuid(),
    status: z
      .enum(STAFF_EVENT_STATUSES)
      .nullish()
      .transform((v) => v ?? null),
    branch: text(MAX_BRANCH),
    note: text(MAX_NOTE),
    note_public: z.boolean().default(false),
    happened_at: z.iso.datetime({ offset: true }).optional(),
  })
  .strict()
  .refine((b) => b.status || b.note, "Choose a status or write a note.")
  .refine((b) => b.status || !b.branch, "A branch needs a status.")
  .refine((b) => b.note || !b.note_public, "Write the note the customer should see.");

/**
 * POST /admin/orders/:id/fulfillments/:fulfillment_id/events (`orders.fulfil` at the parcel's
 * location, issue 483): what happened to a parcel no courier API reports on, or a note about any
 * parcel. `key` is a UUID the form makes when it opens: the same form sent twice answers 200 with
 * the stored event. 409: the form was used for something else, or this was already entered for
 * about the same time. Audited without the note's text.
 */
export async function POST(
  req: MedusaRequest<z.infer<typeof ParcelEventBody>>,
  res: MedusaResponse,
) {
  try {
    const event = await addParcelEvent(
      req.scope,
      { orderId: req.params.id!, fulfillmentId: req.params.fulfillment_id! },
      req.validatedBody,
      auditActor(req),
    );
    res.json({ event });
  } catch (err) {
    if (!(err instanceof MedusaError) || err.type !== MedusaError.Types.CONFLICT) throw err;
    res.status(409).json({ type: err.type, message: err.message });
  }
}
