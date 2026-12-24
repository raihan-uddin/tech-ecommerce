import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { MedusaError } from "@medusajs/framework/utils";
import { closeDeletion } from "../../../../../lib/account-deletion-request";
import { auditActor } from "../../../../../lib/audit/actor";

/**
 * DELETE /admin/demand/deletion-requests/:id (Owner only, issue 223): closes the request without
 * deleting the customer's data, e.g. when they changed their mind on the phone. Audited as
 * `customer.deletion_request.close`. 404 when it is not open any more.
 */
export async function DELETE(req: MedusaRequest, res: MedusaResponse) {
  const id = req.params.id!;
  if (!(await closeDeletion(req.scope, id, auditActor(req)))) {
    throw new MedusaError(MedusaError.Types.NOT_FOUND, "This request is not open any more.");
  }
  res.json({ id, object: "account_deletion_request", deleted: true });
}
