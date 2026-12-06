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

// One category's facet display (issue 969). Audited fail-closed on the category.

type Input = {
  category_id: string;
  attribute_id: string;
  display: FacetDisplay;
  actor: AuditActor;
};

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

const toLink = (row: Link, display: string): CategoryFacetLink => ({
  id: row.id,
  category_id: row.category_id,
  attribute_id: row.attribute_id,
  rank: row.rank,
  is_facet: row.is_facet,
  display,
});

const updateDisplayStep = createStep(
  "update-category-facet-display",
  async ({ category_id, attribute_id, display }: Input, { container }) => {
    const [category] = await container
      .resolve(Modules.PRODUCT)
      .listProductCategories({ id: category_id }, { select: ["id"], take: 1 });
    if (!category) throw new MedusaError(MedusaError.Types.NOT_FOUND, "Category not found");

    const [row] = (await attributes(container).listCategoryAttributes(
      { category_id, attribute_id },
      { relations: ["attribute"], take: 1 },
    )) as Link[];
    if (!row?.attribute?.key) {
      throw new MedusaError(
        MedusaError.Types.NOT_FOUND,
        "This category does not use that attribute",
      );
    }

    if (row.display !== display) {
      await attributes(container).updateCategoryAttributes({ id: row.id, display });
    }
    // `attribute` holds the attribute key. A field named `key` is masked by the audit log.
    const before = { attribute_id, attribute: row.attribute.key, display: row.display };
    const after = { attribute_id, attribute: row.attribute.key, display };
    return new StepResponse(
      { category_attribute: toLink(row, display), before, after },
      { id: row.id, display: row.display },
    );
  },
  async (previous, { container }) => {
    if (!previous) return;
    await attributes(container).updateCategoryAttributes(previous);
  },
);

export const updateCategoryFacetDisplayWorkflow = createWorkflow(
  "update-category-facet-display",
  (input: Input) => {
    const result = updateDisplayStep(input);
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
    return new WorkflowResponse(transform({ result }, ({ result }) => result.category_attribute));
  },
);
