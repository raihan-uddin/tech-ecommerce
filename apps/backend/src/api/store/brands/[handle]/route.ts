import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { MedusaError } from "@medusajs/framework/utils";
import { BRAND_MODULE } from "../../../../modules/brand";
import type BrandModuleService from "../../../../modules/brand/service";
import { BRAND_PUBLIC_FIELDS } from "../route";

/** GET /store/brands/:handle: one active brand; 404 for unknown or inactive (#299). */
export async function GET(req: MedusaRequest<unknown, unknown>, res: MedusaResponse) {
  const [brand] = await req.scope
    .resolve<BrandModuleService>(BRAND_MODULE)
    .listBrands(
      { handle: req.params.handle, is_active: true },
      { select: [...BRAND_PUBLIC_FIELDS], take: 1 },
    );
  if (!brand) throw new MedusaError(MedusaError.Types.NOT_FOUND, "Brand not found");
  res.json({ brand });
}
