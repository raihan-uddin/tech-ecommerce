import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { MedusaError } from "@medusajs/framework/utils";
import { cachedBrandBestSellers, sellableBestSellers } from "../../../../../lib/brand-best-sellers";
import { BRAND_MODULE } from "../../../../../modules/brand";
import type BrandModuleService from "../../../../../modules/brand/service";

/**
 * GET /store/brands/:handle/best-sellers (issue 165): the brand's published products that are
 * in stock, ranked by units sold in the last 30 days, as product handles only
 * (`{ products: string[] }`, at most 10, empty when nothing sold). The ranking is the hourly
 * aggregate in lib/brand-best-sellers; stock is read now. 404 for an unknown or inactive brand.
 */
export async function GET(req: MedusaRequest<unknown, unknown>, res: MedusaResponse) {
  const [brand] = await req.scope
    .resolve<BrandModuleService>(BRAND_MODULE)
    .listBrands({ handle: req.params.handle, is_active: true }, { select: ["id"], take: 1 });
  if (!brand) throw new MedusaError(MedusaError.Types.NOT_FOUND, "Brand not found");
  const ranked = await cachedBrandBestSellers(req.scope);
  res.json({ products: await sellableBestSellers(req.scope, ranked.get(brand.id) ?? []) });
}
