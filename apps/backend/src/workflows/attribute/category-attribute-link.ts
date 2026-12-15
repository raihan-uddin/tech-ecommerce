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
import type { CategoryFacetLink } from "./update-category-facet-display";

// Add a spec attribute to a category's filters, or take one off (issue 1125). Removing soft-
// deletes the link, so a later catalogue import (which skips every pair that ever existed) never
// brings it back; adding it again restores that row at the end of the list. Product values stay
// as they are: only whether the category offers the filter changes. Audited fail-closed.

type Input = {
  category_id: string;
  attribute_id: string;
  op: "add" | "remove";
  actor: AuditActor;
};

type Row = {
  id: string;
  category_id: string;
  attribute_id: string;
  rank: number;
  is_facet: boolean;
  display: FacetDisplay;
  deleted_at?: Date | string | null;
};

type Output = {
  handle: string;
  link: CategoryFacetLink | null;
  before: Record<string, unknown>;
  after: Record<string, unknown>;
};

type Undo = { op: "add" | "remove"; id: string; created: boolean };

/** How a new filter is drawn: a slider for numbers, checkboxes otherwise (staff can change it). */
export const defaultDisplay = (type: string): FacetDisplay =>
  type === "number" ? "range" : "checkbox";

const toLink = (r: Row): CategoryFacetLink => ({
  id: r.id,
  category_id: r.category_id,
  attribute_id: r.attribute_id,
  rank: r.rank,
  is_facet: r.is_facet,
  display: r.display,
});

const linkStep = createStep(
  "category-attribute-link",
  async (input: Input, { container }) => {
    const service = container.resolve<AttributeModuleService>(ATTRIBUTE_MODULE);
    const [category] = await container
      .resolve(Modules.PRODUCT)
      .listProductCategories({ id: input.category_id }, { select: ["id", "handle"], take: 1 });
    if (!category) throw new MedusaError(MedusaError.Types.NOT_FOUND, "Category not found");
    const [attribute] = await service.listAttributes(
      { id: input.attribute_id },
      { select: ["id", "key", "type"], take: 1 },
    );
    if (!attribute) throw new MedusaError(MedusaError.Types.NOT_FOUND, "Attribute not found");

    const rows = (await service.listCategoryAttributes(
      { category_id: input.category_id },
      { withDeleted: true, take: null },
    )) as unknown as Row[];
    const live = rows.filter((r) => !r.deleted_at);
    const row = rows.find((r) => r.attribute_id === input.attribute_id);
    const named = { attribute_id: attribute.id, attribute: attribute.key };

    if (input.op === "remove") {
      if (!row || row.deleted_at) {
        throw new MedusaError(
          MedusaError.Types.NOT_FOUND,
          "This category does not use that attribute",
        );
      }
      await service.softDeleteCategoryAttributes([row.id]);
      const out: Output = {
        handle: category.handle,
        link: null,
        before: { ...named, linked: true },
        after: { ...named, linked: false },
      };
      return new StepResponse(out, { op: "remove", id: row.id, created: false } as Undo);
    }

    if (row && !row.deleted_at) {
      throw new MedusaError(
        MedusaError.Types.INVALID_DATA,
        "This category already uses that attribute",
      );
    }
    const rank = live.length ? Math.max(...live.map((r) => r.rank)) + 1 : 0;
    let saved: Row;
    let created = false;
    if (row) {
      await service.restoreCategoryAttributes([row.id]);
      saved = (await service.updateCategoryAttributes({
        id: row.id,
        rank,
        is_facet: true,
      })) as unknown as Row;
    } else {
      saved = (await service.createCategoryAttributes({
        category_id: input.category_id,
        attribute_id: attribute.id,
        rank,
        is_facet: true,
        display: defaultDisplay(attribute.type),
      })) as unknown as Row;
      created = true;
    }
    const out: Output = {
      handle: category.handle,
      link: toLink(saved),
      before: { ...named, linked: false },
      after: { ...named, linked: true, rank, display: saved.display },
    };
    return new StepResponse(out, { op: "add", id: saved.id, created } as Undo);
  },
  async (undo, { container }) => {
    if (!undo) return;
    const service = container.resolve<AttributeModuleService>(ATTRIBUTE_MODULE);
    if (undo.op === "remove") await service.restoreCategoryAttributes([undo.id]);
    else if (undo.created) await service.deleteCategoryAttributes([undo.id]);
    else await service.softDeleteCategoryAttributes([undo.id]);
  },
);

export const categoryAttributeLinkWorkflow = createWorkflow(
  "category-attribute-link",
  (input: Input) => {
    const result = linkStep(input);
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
      transform({ result }, ({ result }) => ({ handle: result.handle, link: result.link })),
    );
  },
);
