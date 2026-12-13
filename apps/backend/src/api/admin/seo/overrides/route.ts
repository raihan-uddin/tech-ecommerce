import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { countSeoOverrides } from "../../../../lib/seo-overrides";

/**
 * GET /admin/seo/overrides (`content.view`, issue 514): how many products, categories and brands
 * have their own SEO title or description, which win over the templates →
 * {products, categories, brands}.
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  res.json(await countSeoOverrides(req.scope));
}
