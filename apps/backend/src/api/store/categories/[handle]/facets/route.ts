import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { MedusaError, Modules } from "@medusajs/framework/utils";
import { ATTRIBUTE_MODULE } from "../../../../../modules/attribute";
import type AttributeModuleService from "../../../../../modules/attribute/service";

type Option = { value: string; label?: { en?: string; bn?: string } };

/**
 * GET /store/categories/:handle/facets (#155, modules-and-apis §1.3): the category's spec facet
 * definitions in facet order: key (= Meilisearch `attrs.<key>`), label `{en, bn}`, type, unit,
 * display (checkbox | range) and, for enum types, the options with their labels. Counts come
 * from Meilisearch. Brand, price and availability facets are the same for every category and
 * are not listed here.
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const [category] = await req.scope
    .resolve(Modules.PRODUCT)
    .listProductCategories(
      { handle: req.params.handle!, is_active: true, is_internal: false },
      { select: ["id", "handle"], take: 1 },
    );
  if (!category) throw new MedusaError(MedusaError.Types.NOT_FOUND, "Category not found");

  const rows = await req.scope
    .resolve<AttributeModuleService>(ATTRIBUTE_MODULE)
    .listCategoryAttributes(
      { category_id: category.id, is_facet: true },
      { relations: ["attribute"], order: { rank: "ASC" } },
    );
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
  res.json({ category: { id: category.id, handle: category.handle }, facets });
}
