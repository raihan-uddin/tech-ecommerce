import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import type { z } from "@medusajs/framework/zod";
import { previewStockCount } from "../../../../lib/stock-count";
import type { PreviewStockCountBody } from "../validators";

/**
 * POST /admin/stock-count/preview {csv} (`stock.edit`, #318): what the count sheet would change
 * (current → counted per SKU and location), the rows already correct, the rows it rejects and why, and a `token` for the
 * apply. Changes nothing.
 */
export async function POST(
  req: MedusaRequest<z.infer<typeof PreviewStockCountBody>>,
  res: MedusaResponse,
) {
  res.json(await previewStockCount(req.scope, req.validatedBody.csv));
}
