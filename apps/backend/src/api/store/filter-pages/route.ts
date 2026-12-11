import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { MedusaError } from "@medusajs/framework/utils";
import { listStoreFilterPages } from "../../../lib/filter-pages";

/**
 * GET /store/filter-pages?category=<handle> (issues 311, 859): the indexable filter landing
 * pages the shop shows, as `{category_id, category, brand, path, intro: {en, bn}}` (handles;
 * `path` is locale-free). Only these filter URLs are indexable and in the sitemap; every other
 * filter combination is noindex (`GET /store/filter-pages/resolve`). With `category`, that
 * category's pages only.
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const category = req.query.category;
  if (category !== undefined && (typeof category !== "string" || !category)) {
    throw new MedusaError(MedusaError.Types.INVALID_DATA, "category must be one handle");
  }
  const pages = await listStoreFilterPages(req.scope);
  res.json({ filter_pages: category ? pages.filter((p) => p.category === category) : pages });
}
