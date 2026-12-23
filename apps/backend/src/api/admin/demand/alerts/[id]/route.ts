import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { z } from "@medusajs/framework/zod";
import { auditActor } from "../../../../../lib/audit/actor";
import { revalidateWaitingCount } from "../../../../../lib/waiting-count";
import { updateStockAlertWorkflow } from "../../../../../workflows/demand/admin-demand";
import { seesContacts, withoutContacts } from "../../helpers";

export const UpdateAlertBody = z
  .object({ status: z.enum(["active", "notified", "cancelled"]) })
  .strict();

/**
 * POST /admin/demand/alerts/:id {status} (`demand.edit`): cancel an alert, mark it notified by
 * hand (e.g. after a phone call), or re-arm it (`active`, issue 857): only a notified or failed
 * alert, which then waits again and gets a fresh email (400 otherwise; 422 when the same customer
 * already waits for the product). A cancelled alert is never re-activated: the customer or staff
 * withdrew it, and re-arming must not sign someone up again without consent. Audited.
 */
export async function POST(
  req: MedusaRequest<z.infer<typeof UpdateAlertBody>>,
  res: MedusaResponse,
) {
  const { result } = await updateStockAlertWorkflow(req.scope).run({
    input: { id: req.params.id!, status: req.validatedBody.status, actor: auditActor(req) },
  });
  const { id, variant_id, product_id, email, phone, status, created_at, notified_at } = result;
  await revalidateWaitingCount(req.scope, [product_id]); // a cancel or re-arm (issue 817)
  const alert = { id, variant_id, product_id, email, phone, status, created_at, notified_at };
  res.json({ alert: seesContacts(req) ? alert : withoutContacts(alert) });
}
