import type { AuthenticatedMedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { exportOrdersCsvWorkflow } from "../../../../workflows/orders/export-orders";

/**
 * POST /admin/orders/export (`orders.view` + `customers.export`), in place of Medusa's route: the
 * Export button of Medusa's order list, with our payment status (issue 2524). Medusa's own checks
 * of the query still run. → 202 { transaction_id }; the file comes as a notice to who asked.
 */
export async function POST(req: AuthenticatedMedusaRequest, res: MedusaResponse) {
  const { transaction } = await exportOrdersCsvWorkflow(req.scope).run({
    input: { filter: req.filterableFields, to: req.auth_context.actor_id },
  });
  res.status(202).json({ transaction_id: transaction.transactionId });
}
