import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { customerSummary } from "../../../../../lib/customer-summary";
import { can, staffAccess } from "../../../../../lib/rbac/guard";

/**
 * GET /admin/customers/:id/summary (`customers.view`, issue 334): this customer's figures for
 * the customer page. Order figures and money only with `orders.view`; quotations, leads and
 * alerts only with `demand.view` (the keys that open those lists); otherwise the block is null.
 * 404 for an unknown customer.
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const access = staffAccess(req);
  const summary = await customerSummary(req.scope, req.params.id!, {
    orders: can(access, "orders.view"),
    demand: can(access, "demand.view"),
  });
  res.json({ summary });
}
