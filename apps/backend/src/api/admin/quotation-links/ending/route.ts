import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { MedusaError } from "@medusajs/framework/utils";
import { z } from "@medusajs/framework/zod";
import { linksEndingNow } from "../../../../lib/quotation-link";

const Query = z.object({ days: z.coerce.number().int().min(1).max(365) });

/**
 * GET /admin/quotation-links/ending?days= (`settings.view`, issue 1786) → {count}: the quotation
 * links that work now and would stop at once if the period were `days`. Saves nothing.
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const query = Query.safeParse(req.query);
  if (!query.success) {
    throw new MedusaError(MedusaError.Types.INVALID_DATA, "days: a whole number from 1 to 365");
  }
  res.json({ count: await linksEndingNow(req.scope, query.data.days) });
}
