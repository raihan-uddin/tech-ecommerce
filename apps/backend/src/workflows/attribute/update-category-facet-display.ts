import type { MedusaContainer } from "@medusajs/framework/types";
import { MedusaError, Modules } from "@medusajs/framework/utils";
import {
  createStep,
  createWorkflow,
  StepResponse,
  transform,
  WorkflowResponse,
} from "@medusajs/framework/workflows-sdk";
import { recordAuditStep, type AuditActor } from "../../lib/audit/record";
import type { FacetDisplay } from "../../lib/category-facets";
import { ATTRIBUTE_MODULE } from "../../modules/attribute";
import type AttributeModuleService from "../../modules/attribute/service";

// One category's filters (issues 969, 1078): how a filter is drawn, whether it is shown, and the
// order of the list. Audited fail-closed on the category.

type Input = {
  category_id: string;
  actor: AuditActor;
} & (
  | { attribute_id: string; display?: FacetDisplay; is_facet?: boolean; order?: undefined }
  /** Every attribute of the category, in the new order. */
  | { order: string[]; attribute_id?: undefined }
);

type Link = {
  id: string;
  category_id: string;
  attribute_id: string;
  rank: number;
  is_facet: boolean;
  display: FacetDisplay;
  attribute?: { key: string } | null;
};

export type CategoryFacetLink = {
  id: string;
  category_id: string;
  attribute_id: string;
  rank: number;
  is_facet: boolean;
  display: string;
};

const attributes = (c: MedusaContainer) => c.resolve<AttributeModuleService>(ATTRIBUTE_MODULE);

const toLink = (row: Link): CategoryFacetLink => ({
  id: row.id,
  category_id: row.category_id,
  attribute_id: row.attribute_id,
  rank: row.rank,
  is_facet: row.is_facet,
  display: row.display,
});

type Output = {
  handle: string;
  links: CategoryFacetLink[];
  before: Record<string, unknown>;
  after: Record<string, unknown>;
};

type Undo = { id: string; rank?: number; is_facet?: boolean; display?: FacetDisplay }[];

const updateFacetsStep = createStep(
  "update-category-facet-display",
  async (input: Input, { container }) => {
    const { category_id } = input;
    const [category] = await container
      .resolve(Modules.PRODUCT)
      .listProductCategories({ id: category_id }, { select: ["id", "handle"], take: 1 });
    if (!category) throw new MedusaError(MedusaError.Types.NOT_FOUND, "Category not found");

    const rows = (await attributes(container).listCategoryAttributes(
      { category_id },
      { relations: ["attribute"], order: { rank: "ASC" }, take: null },
    )) as Link[];
    const keyOf = (r: Link) => r.attribute?.key ?? r.attribute_id;

    if (input.order) {
      const byAttribute = new Map(rows.map((r) => [r.attribute_id, r]));
      const complete =
        input.order.length === rows.length &&
        new Set(input.order).size === rows.length &&
        input.order.every((id) => byAttribute.has(id));
      if (!complete) {
        throw new MedusaError(
          MedusaError.Types.INVALID_DATA,
          "order must list every attribute of this category once",
        );
      }
      const next = input.order.map((id, rank) => ({ ...byAttribute.get(id)!, rank }));
      const moved = next.filter((r) => r.rank !== byAttribute.get(r.attribute_id)!.rank);
      if (moved.length) {
        await attributes(container).updateCategoryAttributes(
          moved.map((r) => ({ id: r.id, rank: r.rank })),
        );
      }
      const undo: Undo = moved.map((r) => ({
        id: r.id,
        rank: byAttribute.get(r.attribute_id)!.rank,
      }));
      // `order` holds attribute keys. A field named `key` is masked by the audit log.
      const out: Output = {
        handle: category.handle,
        links: next.map(toLink),
        before: { order: rows.map(keyOf) },
        after: { order: next.map(keyOf) },
      };
      return new StepResponse(out, undo);
    }

    const row = rows.find((r) => r.attribute_id === input.attribute_id);
    if (!row?.attribute?.key) {
      throw new MedusaError(
        MedusaError.Types.NOT_FOUND,
        "This category does not use that attribute",
      );
    }
    const change = {
      ...(input.display !== undefined ? { display: input.display } : {}),
      ...(input.is_facet !== undefined ? { is_facet: input.is_facet } : {}),
    };
    const previous = {
      ...(input.display !== undefined ? { display: row.display } : {}),
      ...(input.is_facet !== undefined ? { is_facet: row.is_facet } : {}),
    };
    if (JSON.stringify(change) !== JSON.stringify(previous)) {
      await attributes(container).updateCategoryAttributes({ id: row.id, ...change });
    }
    const named = { attribute_id: row.attribute_id, attribute: row.attribute.key };
    const out: Output = {
      handle: category.handle,
      links: [toLink({ ...row, ...change })],
      before: { ...named, ...previous },
      after: { ...named, ...change },
    };
    return new StepResponse(out, [{ id: row.id, ...previous }] as Undo);
  },
  async (undo, { container }) => {
    if (undo?.length) await attributes(container).updateCategoryAttributes(undo);
  },
);

export const updateCategoryFacetDisplayWorkflow = createWorkflow(
  "update-category-facet-display",
  (input: Input) => {
    const result = updateFacetsStep(input);
    recordAuditStep(
      transform({ input, result }, ({ input, result }) => ({
        actor: input.actor,
        action: "category.attributes.update",
        entity_type: "product_category",
        entity_id: input.category_id,
        before: result.before,
        after: result.after,
      })),
    );
    return new WorkflowResponse(
      transform({ result }, ({ result }) => ({ handle: result.handle, links: result.links })),
    );
  },
);
