import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { z } from "@medusajs/framework/zod";
import { count } from "../count/route";

export const CountByOwnerBody = z
  .object({ no_cash_collected: z.literal(true), parcel_cancelled: z.literal(true) })
  .partial()
  .strict();

/**
 * POST /admin/unsettled-payments/:id/count-by-owner {no_cash_collected?, parcel_cancelled?} (Owner
 * only, issue 1978): the same as `count`, with what only the Owner can say (`OwnerSays`).
 *
 * `{ok: false, warning: "parcel_unclear"}`: nothing was saved, because a cancelled parcel may still
 * be at its courier. The same request with `parcel_cancelled: true` saves it.
 */
export const POST = (req: MedusaRequest<z.infer<typeof CountByOwnerBody>>, res: MedusaResponse) =>
  count(req, res, req.validatedBody);
