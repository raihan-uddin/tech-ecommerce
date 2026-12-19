import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { MedusaError } from "@medusajs/framework/utils";
import { listStoreFilterPages } from "../../../lib/filter-pages";

/**
 * GET /store/filter-pages?category=<handle> (issues 311, 859): the filter landing pages the shop
 * shows, published or not, as `{category_id, category, brand, attribute, path, slug, published,
 * intro, seo_title, h1, seo_description, has_products}` (handles; `path` is locale-free). Demand
 * fields stay in admin. `has_products`: a published product with that brand or value is in the
 * category or under it (one query, kept a minute), so the storefront need not read every
 * product's attributes. A published page with products is indexable and in the sitemap; an
 * unpublished one is shown noindex. Every other filter combination is noindex (`GET /store/filter-pages/resolve`).
 * With `category`, that category's pages only.
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const category = req.query.category;
  if (category !== undefined && (typeof category !== "string" || !category)) {
    throw new MedusaError(MedusaError.Types.INVALID_DATA, "category must be one handle");
  }
  const pages = await listStoreFilterPages(req.scope);
  res.json({ filter_pages: category ? pages.filter((p) => p.category === category) : pages });
}
