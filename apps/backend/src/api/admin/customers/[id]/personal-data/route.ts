import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { auditActor } from "../../../../../lib/audit/actor";
import { recordAudit } from "../../../../../lib/audit/record";
import { exportPersonalData } from "../../../../../lib/personal-data";

/**
 * GET /admin/customers/:id/personal-data (Owner only, security review M2): everything the shop
 * holds about the customer, as a JSON file, for an access request. The audit entry (ids only)
 * is written before the data leaves; if it cannot be written, nothing is sent.
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const id = req.params.id!;
  const data = await exportPersonalData(req.scope, id);
  await recordAudit(req.scope, {
    actor: auditActor(req),
    action: "customer.data_export",
    entity_type: "customer",
    entity_id: id,
    after: { orders: data.orders.length },
  });
  res.setHeader("Content-Disposition", `attachment; filename="customer-${id}.json"`);
  res.setHeader("Cache-Control", "no-store");
  res.json(data);
}
