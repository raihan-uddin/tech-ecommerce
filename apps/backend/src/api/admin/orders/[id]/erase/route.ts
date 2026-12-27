import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { MedusaError } from "@medusajs/framework/utils";
import type { z } from "@medusajs/framework/zod";
import { auditActor } from "../../../../../lib/audit/actor";
import { orderOpenPoints } from "../../../../../lib/customer-open-points";
import { eraseOrderPersonalData } from "../../../../../lib/personal-data";
import { conflict, EraseCustomerBody, POINTS_NOT_SEEN } from "../../../customers/[id]/erase/route";

export const EraseOrderBody = EraseCustomerBody.omit({ request_id: true });

/**
 * POST /admin/orders/:id/erase {confirm: "ERASE", open_points_seen?} (Owner only, issue 2059): the
 * erase of POST /admin/customers/:id/erase for an order without a customer record. The order gets an
 * empty record, which stays. Refused for the same reasons, and with 409 when it has a customer.
 * 200 `{erased: {<what>: <rows>}}`. Other orders with the same mobile are not touched.
 */
export async function POST(
  req: MedusaRequest<z.infer<typeof EraseOrderBody>>,
  res: MedusaResponse,
) {
  const id = req.params.id!;
  try {
    const points = await orderOpenPoints(req.scope, id);
    if (
      !points.open_orders.length &&
      points.fingerprint &&
      points.fingerprint !== req.validatedBody.open_points_seen
    ) {
      return conflict(res, POINTS_NOT_SEEN);
    }
    const { erased } = await eraseOrderPersonalData(req.scope, id, auditActor(req));
    res.json({ erased });
  } catch (err) {
    if (!(err instanceof MedusaError) || err.type !== MedusaError.Types.CONFLICT) throw err;
    conflict(res, err.message);
  }
}
