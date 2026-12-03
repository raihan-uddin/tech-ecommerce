import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { stockCountTemplate } from "../../../../lib/stock-count";

/**
 * GET /admin/stock-count/template (`stock.edit`, #318) → {csv}: the count sheet, one row per
 * product with tracked stock and location, quantity empty.
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  res.json({ csv: await stockCountTemplate(req.scope) });
}
