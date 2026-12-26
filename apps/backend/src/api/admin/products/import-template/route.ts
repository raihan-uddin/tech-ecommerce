import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { productImportTemplate } from "../../../../lib/product-import-template";

/**
 * GET /admin/products/import-template (the permission of the import, issue 1994) → {csv}: the file
 * staff fill in with new products.
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  res.json({ csv: await productImportTemplate(req.scope) });
}
