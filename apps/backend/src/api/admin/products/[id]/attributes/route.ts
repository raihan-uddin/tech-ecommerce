import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, MedusaError } from "@medusajs/framework/utils";
import { z } from "@medusajs/framework/zod";
import {
  ATTRIBUTES_CHANGED_MESSAGE,
  attributeValuesVersion,
} from "../../../../../lib/attribute-values-version";
import { auditActor } from "../../../../../lib/audit/actor";
import {
  DOOR_ATTRIBUTES,
  isDoorAttribute,
  ROLE_ATTRIBUTES,
} from "../../../../../lib/builder/attribute-rules";
import { builderFlags } from "../../../../../lib/builder";
import { can, staffAccess } from "../../../../../lib/rbac/guard";
import { ATTRIBUTE_MODULE } from "../../../../../modules/attribute";
import type AttributeModuleService from "../../../../../modules/attribute/service";
import { setProductAttributesWorkflow } from "../../../../../workflows/attribute/set-product-attributes";

export const ATTRIBUTE_FIELDS = ["id", "key", "label", "type", "unit", "options"] as const;

/**
 * The attributes a product can have (those of its categories, in facet order; then the builder
 * attributes of its builder role that the category does not list, issue 1518: a PoE switch's
 * uplink ports and speed; then any other attribute it already has a value for, so a full replace
 * never drops a value the editor did not show) and its current values. Door products (issue 606)
 * have no category of their own to say so: once a product has one door value it lists all door
 * attributes; until then they are in `door_attributes`, for staff to open. Without `builder.edit`
 * the door attributes are in `read_only` and not offered. `door_product` (issue 2400): it has a door
 * value, or it is in one of the client's door categories (client.json `builder.doorCategories`,
 * with their subcategories), so the new admin points to the door fields only there; the old
 * admin keeps offering them on any product (a bracket in another category).
 */
async function productAttributes(
  container: MedusaContainer,
  productId: string,
  mayEditDoorFacts: boolean,
) {
  const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "product",
    fields: ["id", "categories.id", "categories.mpath"],
    filters: { id: productId },
  });
  const product = data[0] as { categories?: Category[] } | undefined;
  if (!product) throw new MedusaError(MedusaError.Types.NOT_FOUND, "Product not found");

  const service = container.resolve<AttributeModuleService>(ATTRIBUTE_MODULE);
  const categoryIds = (product.categories ?? []).map((c) => c.id);
  const [links, values] = await Promise.all([
    categoryIds.length
      ? service.listCategoryAttributes(
          { category_id: categoryIds },
          { select: ["attribute_id", "rank"], order: { rank: "ASC" } },
        )
      : [],
    service.listProductAttributeValues({ product_id: productId }),
  ]);
  const ids = [
    ...new Set([
      ...links.map((l) => l.attribute_id),
      ...(await roleAttributeIds(service, values)),
      ...values.map((v) => v.attribute_id),
    ]),
  ];
  const door = await service.listAttributes(
    { key: [...DOOR_ATTRIBUTES], is_builder_attr: true },
    { select: [...ATTRIBUTE_FIELDS] },
  );
  door.sort((a, b) => doorRank(a.key) - doorRank(b.key));
  const isDoorProduct = door.some((a) => ids.includes(a.id));
  if (isDoorProduct) ids.push(...door.map((a) => a.id).filter((id) => !ids.includes(id)));
  const attributes = ids.length
    ? await service.listAttributes({ id: ids }, { select: [...ATTRIBUTE_FIELDS] })
    : [];
  const order = new Map(ids.map((id, i) => [id, i]));
  attributes.sort((a, b) => order.get(a.id)! - order.get(b.id)!);
  return {
    attributes,
    door_attributes: isDoorProduct || !mayEditDoorFacts ? [] : door,
    door_product: isDoorProduct || (await inDoorCategory(container, product.categories ?? [])),
    read_only: mayEditDoorFacts
      ? []
      : attributes.filter((a) => isDoorAttribute(a.key)).map((a) => a.id),
    values: values.map((v) => ({
      attribute_id: v.attribute_id,
      value_text: v.value_text,
      value_list: v.value_list,
      value_number: v.value_number === null ? null : Number(v.value_number),
      value_bool: v.value_bool,
    })),
    version: attributeValuesVersion(values),
  };
}

type Category = { id: string; mpath?: string | null };

/** In one of the client's door categories, or below one (issue 2400). */
async function inDoorCategory(container: MedusaContainer, categories: Category[]) {
  const handles = (await builderFlags()).doorCategories;
  if (!handles.length || !categories.length) return false;
  const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "product_category",
    fields: ["id"],
    filters: { handle: handles },
  });
  const door = new Set((data as { id: string }[]).map((c) => c.id));
  return categories.some((c) => (c.mpath || c.id).split(".").some((id) => door.has(id)));
}

const doorRank = (key: string) => (DOOR_ATTRIBUTES as readonly string[]).indexOf(key);

/**
 * Builder attributes of the product's role beyond its category's (issue 1518). A PoE switch: a
 * value for `poe_ports` and none for `channels` (the engine's rule, data entry being partial).
 */
async function roleAttributeIds(
  service: AttributeModuleService,
  values: { attribute_id: string }[],
): Promise<string[]> {
  const extra: readonly string[] = ROLE_ATTRIBUTES.poe_switch;
  const defs = await service.listAttributes(
    { key: ["poe_ports", "channels", ...extra] },
    { select: ["id", "key", "is_builder_attr"] },
  );
  const has = (key: string) => {
    const def = defs.find((d) => d.key === key);
    return !!def && values.some((v) => v.attribute_id === def.id);
  };
  if (!has("poe_ports") || has("channels")) return [];
  return extra.flatMap((key) => {
    const def = defs.find((d) => d.key === key && d.is_builder_attr);
    return def ? [def.id] : [];
  });
}

const mayEditDoorFacts = (req: MedusaRequest) => can(staffAccess(req), "builder.edit");

/** GET /admin/products/:id/attributes (`catalogue.view`, #302). */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  res.json(await productAttributes(req.scope, req.params.id!, mayEditDoorFacts(req)));
}

export const SetProductAttributesBody = z
  .object({
    values: z
      .array(
        z
          .object({
            attribute_id: z.string().min(1).max(100),
            // Typed per attribute: enum/text string, enum_multi string list, number, boolean.
            value: z.union([z.string(), z.array(z.string()), z.number(), z.boolean()]),
          })
          .strict(),
      )
      .max(500),
    // The `version` the editor read (issue 2347); optional, so Medusa's admin saves as before.
    expected_version: z.string().min(1).max(100).optional(),
  })
  .strict();

/**
 * POST /admin/products/:id/attributes {values:[{attribute_id, value}]} (`catalogue.edit_content`):
 * **full replace**: attributes not in the list are cleared. Each value is checked against its
 * attribute's type and options; any error is a 400 and nothing changes. A changed door fact
 * (issue 606) also needs `builder.edit`, else 403. With `expected_version` (the `version` of
 * GET) and the stored values moved on since: 409 `attributes_changed` with the `version` there is
 * now, and nothing changes (issue 2347). Audited; emits `attribute.product.updated`. Answers like
 * GET.
 */
export async function POST(
  req: MedusaRequest<z.infer<typeof SetProductAttributesBody>>,
  res: MedusaResponse,
) {
  const productId = req.params.id!;
  const { values, expected_version } = req.validatedBody;
  const ids = values.map((v) => v.attribute_id);
  if (new Set(ids).size !== ids.length) {
    throw new MedusaError(MedusaError.Types.INVALID_DATA, "Each attribute may appear once");
  }
  const attributes = ids.length
    ? await req.scope
        .resolve<AttributeModuleService>(ATTRIBUTE_MODULE)
        .listAttributes({ id: ids }, { select: ["id", "key"] })
    : [];
  const keyOf = new Map(attributes.map((a) => [a.id, a.key]));
  const unknown = ids.filter((id) => !keyOf.has(id));
  if (unknown.length) {
    throw new MedusaError(
      MedusaError.Types.INVALID_DATA,
      `Unknown attribute: ${unknown.join(", ")}`,
    );
  }
  const saved = await setProductAttributesWorkflow(req.scope)
    .run({
      input: {
        product_id: productId,
        values: Object.fromEntries(values.map((v) => [keyOf.get(v.attribute_id)!, v.value])),
        actor: auditActor(req),
        may_edit_door_facts: mayEditDoorFacts(req),
        ...(expected_version === undefined ? {} : { expected_version }),
      },
    })
    .then(
      () => true,
      (err: MedusaError) => {
        // Only the version check's refusal; any other conflict is answered as it is.
        const stale =
          expected_version !== undefined &&
          err.type === MedusaError.Types.CONFLICT &&
          err.message === ATTRIBUTES_CHANGED_MESSAGE;
        if (!stale) throw err;
        return false;
      },
    );
  if (!saved) {
    const now = await req.scope
      .resolve<AttributeModuleService>(ATTRIBUTE_MODULE)
      .listProductAttributeValues({ product_id: productId });
    res.status(409).json({
      type: "conflict",
      code: "attributes_changed",
      message: ATTRIBUTES_CHANGED_MESSAGE,
      version: attributeValuesVersion(now),
    });
    return;
  }
  res.json(await productAttributes(req.scope, productId, mayEditDoorFacts(req)));
}
