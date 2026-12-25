import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { customerOpenPoints } from "../../../../../lib/customer-open-points";

/**
 * GET /admin/customers/:id/open-points (Owner only, issue 223): what is still running with this
 * customer, to read before an erase: `{open_points: {deleted, last_order_id, erased, request,
 * open_orders, open_returns, warranty, unpaid, owed, fingerprint, other_records, kept, can_email,
 * email_unconfirmed}}`. 404 for an unknown customer;
 * one whose record was deleted is found (issue 2010).
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  res.setHeader("Cache-Control", "no-store");
  res.json({ open_points: await customerOpenPoints(req.scope, req.params.id!) });
}
