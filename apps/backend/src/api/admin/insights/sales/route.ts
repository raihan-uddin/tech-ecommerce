import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { salesReport } from "../../../../lib/sales-report";

/**
 * GET /admin/insights/sales?from=YYYY-MM-DD&to=YYYY-MM-DD (`reports.view`, Owner, Manager and Accounts;
 * issue 452): the sales of a period (Dhaka days, both included; default the last 30 days) and of
 * the period before it → { from, to, previous: {from, to}, current and before: {orders, revenue,
 * average}, by_status, top_products and top_brands: [{id, name, units, revenue}] }. At most 366
 * days. Read only; the rules are in src/lib/sales-report.ts.
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const q = req.query as Record<string, unknown>;
  const day = (v: unknown) => (typeof v === "string" && v ? v : undefined);
  res.json(await salesReport(req.scope, { from: day(q.from), to: day(q.to) }));
}
