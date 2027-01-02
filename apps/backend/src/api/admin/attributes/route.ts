import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { MedusaError } from "@medusajs/framework/utils";
import { isDoorAttribute } from "../../../lib/builder/attribute-rules";
import { can, staffAccess } from "../../../lib/rbac/guard";
import { ATTRIBUTE_MODULE } from "../../../modules/attribute";
import type AttributeModuleService from "../../../modules/attribute/service";

const FIELDS = [
  "id",
  "key",
  "label",
  "type",
  "unit",
  "better",
  "options",
  "spec_group",
  "is_filter",
  "is_builder_attr",
] as const;

/**
 * GET /admin/attributes (`catalogue.view`, #302): every attribute definition, by key, and the ids of
 * those this user may not change (`read_only`: the door attributes without `builder.edit`, #606).
 * With `?category_id=` only that category's attributes, in facet order, each with its facet
 * settings `{rank, is_facet, display}`.
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const service = req.scope.resolve<AttributeModuleService>(ATTRIBUTE_MODULE);
  const categoryId = req.query.category_id;
  if (categoryId === undefined) {
    const attributes = await service.listAttributes(
      {},
      { select: [...FIELDS], order: { key: "ASC" } },
    );
    const read_only = can(staffAccess(req), "builder.edit")
      ? []
      : attributes.filter((a) => isDoorAttribute(a.key)).map((a) => a.id);
    return res.json({ attributes, read_only });
  }
  if (typeof categoryId !== "string" || !categoryId) {
    throw new MedusaError(MedusaError.Types.INVALID_DATA, "category_id must be one id");
  }
  const links = await service.listCategoryAttributes(
    { category_id: categoryId },
    { select: ["attribute_id", "rank", "is_facet", "display"], order: { rank: "ASC", id: "ASC" } },
  );
  const defs = links.length
    ? await service.listAttributes(
        { id: links.map((l) => l.attribute_id) },
        { select: [...FIELDS] },
      )
    : [];
  const byId = new Map(defs.map((d) => [d.id, d]));
  res.json({
    attributes: links.map((l) => ({
      ...byId.get(l.attribute_id)!,
      category: { rank: l.rank, is_facet: l.is_facet, display: l.display },
    })),
  });
}
