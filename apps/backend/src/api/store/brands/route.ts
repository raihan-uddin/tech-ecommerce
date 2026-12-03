import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { BRAND_MODULE } from "../../../modules/brand";
import type BrandModuleService from "../../../modules/brand/service";

export const BRAND_PUBLIC_FIELDS = [
  "id",
  "name",
  "handle",
  "logo_url",
  "description",
  "website",
  "rank",
] as const;

/** GET /store/brands: active brands in display order (#299). */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const brands = await req.scope
    .resolve<BrandModuleService>(BRAND_MODULE)
    .listBrands(
      { is_active: true },
      { select: [...BRAND_PUBLIC_FIELDS], order: { rank: "ASC", name: "ASC" } },
    );
  res.json({ brands });
}
