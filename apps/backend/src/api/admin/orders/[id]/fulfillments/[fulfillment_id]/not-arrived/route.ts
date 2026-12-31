import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { z } from "@medusajs/framework/zod";
import { auditActor } from "../../../../../../../lib/audit/actor";
import { closeNotArrived, NotArrivedRefused } from "../../../../../../../lib/parcel-not-arrived";

const note = z.string().trim().min(3).max(500);
const location_id = z.string().min(1).max(100).optional();
const cameBack = z.literal("came_back");

export const NotArrivedBody = z.union([
  z
    .object({ result: cameBack, sellable: z.literal(true), note: note.optional(), location_id })
    .strict(),
  z.object({ result: cameBack, sellable: z.literal(false), note, location_id }).strict(),
  z.object({ result: z.literal("lost"), note, location_id }).strict(),
]);

/**
 * POST /admin/orders/:id/fulfillments/:fulfillment_id/not-arrived (issue 1965): a parcel that was
 * sent and never delivered came back (`orders.fulfil`), or is lost (`payments.mark_paid` too).
 * `note` is needed when the goods do not go back on sale. The order can then be packed again or
 * cancelled. 409 with a sentence for staff when it cannot be recorded; `code: "location_gone"`:
 * send `location_id`. Under the order's lock and with no open change (middlewares). Audited in the
 * same transaction: `order.parcel_came_back`, `order.parcel_lost`.
 */
export async function POST(
  req: MedusaRequest<z.infer<typeof NotArrivedBody>>,
  res: MedusaResponse,
) {
  try {
    const parcel = await closeNotArrived(req.scope, {
      ...req.validatedBody,
      order_id: req.params.id!,
      fulfillment_id: req.params.fulfillment_id!,
      actor: auditActor(req),
    });
    res.json({ parcel });
  } catch (err) {
    if (!(err instanceof NotArrivedRefused)) throw err;
    res.status(409).json({ type: "not_allowed", code: err.code, message: err.message });
  }
}
