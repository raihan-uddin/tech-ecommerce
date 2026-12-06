import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { MedusaError, Modules } from "@medusajs/framework/utils";
import { categoryPricesUpdatedAt } from "../../../../../lib/category-prices-updated";
import { ATTRIBUTE_MODULE } from "../../../../../modules/attribute";
import type AttributeModuleService from "../../../../../modules/attribute/service";

type Option = { value: string; label?: { en?: string; bn?: string } };

/**
 * GET /store/categories/:handle/facets (#155, #976, modules-and-apis §1.3): the category's spec
 * facet definitions in facet order plus `prices_updated_at` (max `price.updated_at` across
 * published variants in the category and its sub-categories, or null). Counts come from
 * Meilisearch. Brand, price and availability facets are generic and not listed here.
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const [category] = await req.scope
    .resolve(Modules.PRODUCT)
    .listProductCategories(
      { handle: req.params.handle!, is_active: true, is_internal: false },
      { select: ["id", "handle"], take: 1 },
    );
  if (!category) throw new MedusaError(MedusaError.Types.NOT_FOUND, "Category not found");

  const [rows, prices_updated_at] = await Promise.all([
    req.scope
      .resolve<AttributeModuleService>(ATTRIBUTE_MODULE)
      .listCategoryAttributes(
        { category_id: category.id, is_facet: true },
        { relations: ["attribute"], order: { rank: "ASC" } },
      ),
    categoryPricesUpdatedAt(req.scope, category.id),
  ]);
  const facets = rows.map((r) => {
    const a = r.attribute;
    return {
      key: a.key,
      label: a.label,
      type: a.type,
      unit: a.unit ?? null,
      display: r.display,
      options: Array.isArray(a.options)
        ? (a.options as Option[]).map((o) => ({ value: o.value, label: o.label ?? null }))
        : null,
    };
  });
  res.json({
    category: { id: category.id, handle: category.handle },
    facets,
    prices_updated_at,
  });
}
