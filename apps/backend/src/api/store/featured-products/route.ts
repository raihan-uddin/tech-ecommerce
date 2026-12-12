import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { MedusaError, Modules, ProductStatus } from "@medusajs/framework/utils";

export const FEATURED_DEFAULT_LIMIT = 10;
export const FEATURED_MAX_LIMIT = 50;
/** Flagged products read at most, before the ones hidden from Google are left out. */
const FEATURED_SCAN = 200;

/**
 * GET /store/featured-products?limit= (issue 1118): the ids of the published products staff
 * switched on for the home page's "Featured" row (`metadata.featured: true`), newest first,
 * whatever their age. Products hidden from Google (`seo_noindex`) are left out, as the row does.
 * Ids only: the storefront reads the cards through `/store/products?id=`, which applies the
 * sales channel, prices and stock state.
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const limit = req.query.limit === undefined ? FEATURED_DEFAULT_LIMIT : Number(req.query.limit);
  if (!Number.isInteger(limit) || limit < 1 || limit > FEATURED_MAX_LIMIT) {
    throw new MedusaError(
      MedusaError.Types.INVALID_DATA,
      `limit must be a whole number from 1 to ${FEATURED_MAX_LIMIT}`,
    );
  }
  const flagged = await req.scope.resolve(Modules.PRODUCT).listProducts(
    // The product module filters JSON columns by key; its filter type does not list `metadata`.
    { status: ProductStatus.PUBLISHED, metadata: { featured: true } } as Record<string, unknown>,
    { select: ["id", "metadata"], order: { created_at: "DESC" }, take: FEATURED_SCAN },
  );
  const products = flagged
    .filter((p) => p.metadata?.seo_noindex !== true)
    .slice(0, limit)
    .map((p) => ({ id: p.id }));
  res.json({ products, limit });
}
