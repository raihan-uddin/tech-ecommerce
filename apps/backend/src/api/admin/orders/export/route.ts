import type { AuthenticatedMedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { auditActor } from "../../../../lib/audit/actor";
import { recordAudit } from "../../../../lib/audit/record";
import { exportOrdersCsvWorkflow } from "../../../../workflows/orders/export-orders";

/**
 * POST /admin/orders/export (`orders.view` + `customers.export`), in place of Medusa's route: the
 * Export button of Medusa's order list, with our payment status (issue 2524). Medusa's own checks
 * of the query still run. → 202 { transaction_id }; the file comes as a notice to who asked.
 * The activity log gets the names of the filters, never their values: a search can be a phone number.
 */
export async function POST(req: AuthenticatedMedusaRequest, res: MedusaResponse) {
  // First, as in the activity log's own export: no entry, no file.
  await recordAudit(req.scope, {
    actor: auditActor(req),
    action: "orders.export",
    entity_type: "orders",
    after: {
      file: "orders",
      filters: Object.keys(req.query).filter((name) => name in req.filterableFields),
    },
  });
  const { transaction } = await exportOrdersCsvWorkflow(req.scope).run({
    input: { filter: req.filterableFields, to: req.auth_context.actor_id },
  });
  res.status(202).json({ transaction_id: transaction.transactionId });
}
