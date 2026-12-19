import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { MedusaError, Modules } from "@medusajs/framework/utils";
import { filterIndexing, listStoreFilterPages } from "../../../../lib/filter-pages";

/**
 * GET /store/filter-pages/resolve?category=<handle>&<filter>=<value>… (issue 311): may this
 * filter combination on a category be indexed? Every query key besides `category` is a filter
 * applied on the category page (`brand=dahua`, `in_stock=1`, a spec filter …; a repeated key is
 * several values). Answers `{noindex, filter_page}`: `noindex: false` with the landing page only
 * for one published brand (`brand`) or one published attribute value (`attr_<key>`), and nothing
 * else. `noindex: true` and `filter_page: null` for every other combination, including an
 * unpublished page. 404 for a category the shop does not show.
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const { category: handle, ...rest } = req.query;
  if (typeof handle !== "string" || !handle) {
    throw new MedusaError(MedusaError.Types.INVALID_DATA, "category must be one handle");
  }
  const [category] = await req.scope
    .resolve(Modules.PRODUCT)
    .listProductCategories(
      { handle, is_active: true, is_internal: false },
      { select: ["id"], take: 1 },
    );
  if (!category) throw new MedusaError(MedusaError.Types.NOT_FOUND, "Category not found");

  const filters = Object.fromEntries(
    Object.entries(rest).map(([name, value]) => [name, [value].flat().map(String)]),
  );
  res.json(filterIndexing(await listStoreFilterPages(req.scope), category.id, filters));
}
