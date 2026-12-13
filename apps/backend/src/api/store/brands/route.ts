import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { MedusaError } from "@medusajs/framework/utils";
import { BRAND_MODULE } from "../../../modules/brand";
import type BrandModuleService from "../../../modules/brand/service";

export const BRAND_PUBLIC_FIELDS = [
  "id",
  "name",
  "handle",
  "logo_url",
  "description",
  "content",
  "website",
  "rank",
] as const;

export const BRANDS_DEFAULT_LIMIT = 50;
export const BRANDS_MAX_LIMIT = 200;

function intParam(value: unknown, name: string, fallback: number, max: number): number {
  if (value === undefined) return fallback;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 0 || n > max) {
    throw new MedusaError(
      MedusaError.Types.INVALID_DATA,
      `${name} must be a whole number from 0 to ${max}`,
    );
  }
  return n;
}

/** GET /store/brands?limit=&offset=: active brands in display order (#299). */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const limit = intParam(req.query.limit, "limit", BRANDS_DEFAULT_LIMIT, BRANDS_MAX_LIMIT);
  const offset = intParam(req.query.offset, "offset", 0, Number.MAX_SAFE_INTEGER);
  const [brands, count] = await req.scope
    .resolve<BrandModuleService>(BRAND_MODULE)
    .listAndCountBrands(
      { is_active: true },
      {
        select: [...BRAND_PUBLIC_FIELDS],
        order: { rank: "ASC", name: "ASC" },
        take: limit,
        skip: offset,
      },
    );
  res.json({ brands, count, limit, offset });
}
