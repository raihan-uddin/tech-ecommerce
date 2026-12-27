import { ContainerRegistrationKeys, MedusaError } from "@medusajs/framework/utils";
import {
  createStep,
  createWorkflow,
  StepResponse,
  transform,
  WorkflowResponse,
} from "@medusajs/framework/workflows-sdk";
import { updateProductVariantsWorkflow } from "@medusajs/medusa/core-flows";
import { recordAuditStep, type AuditActor } from "../../lib/audit/record";
import { saleUnit } from "../../lib/sale-unit";

// How one variant is sold (issue 840, `catalogue.edit` and `prices.edit`): by the metre with a
// minimum and a step, or as one piece. Kept in the variant's metadata (`sold_by`, `metre_min`, `metre_step`), which
// the cart hooks, the search index and the storefront read. Medusa's own variant update emits
// the event the search index and the storefront cache follow, and its undo puts the metadata
// back; the audit entry is written last, so a failed audit write undoes the change.

export type SaleUnitInput = {
  variant_id: string;
  sold_by: "metre" | "piece";
  /** Whole metres; kept on a piece variant too, for when it is switched back. */
  metre_min: number;
  metre_step: number;
  actor: AuditActor;
};

type Metadata = Record<string, unknown> | null;

/** The setting as the admin widget and the audit entry show it. */
export function saleUnitView(variant: Metadata, product: Metadata) {
  const unit = saleUnit(variant, product);
  return {
    sold_by: unit.soldBy,
    metre_min: unit.soldBy === "metre" ? unit.min : 1,
    metre_step: unit.soldBy === "metre" ? unit.step : 1,
    /** False while the variant still follows its product (the catalogue import's `unit`). */
    set_on_variant: variant?.sold_by === "metre" || variant?.sold_by === "piece",
  };
}

const readVariantStep = createStep(
  "read-variant-sale-unit",
  async ({ variant_id }: SaleUnitInput, { container }) => {
    const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
      entity: "product_variant",
      fields: ["id", "metadata", "product.metadata"],
      filters: { id: variant_id },
    });
    const variant = data[0] as
      { metadata?: Metadata; product?: { metadata?: Metadata } | null } | undefined;
    if (!variant) throw new MedusaError(MedusaError.Types.NOT_FOUND, "Variant not found");
    return new StepResponse(
      saleUnitView(variant.metadata ?? null, variant.product?.metadata ?? null),
    );
  },
);

export const updateVariantSaleUnitWorkflow = createWorkflow(
  "update-variant-sale-unit",
  (input: SaleUnitInput) => {
    const before = readVariantStep(input);
    const metadata = transform({ input }, ({ input }) => ({
      sold_by: input.sold_by,
      metre_min: input.metre_min,
      metre_step: input.metre_step,
    }));
    // Medusa merges variant metadata: the variant's other keys stay.
    updateProductVariantsWorkflow.runAsStep({
      input: transform({ input, metadata }, ({ input, metadata }) => ({
        selector: { id: input.variant_id },
        update: { metadata },
      })),
    });
    recordAuditStep(
      transform({ input, before, metadata }, ({ input, before, metadata }) => ({
        actor: input.actor,
        action: "variant.sale_unit.update",
        entity_type: "product_variant",
        entity_id: input.variant_id,
        before,
        after: metadata,
      })),
    );
    return new WorkflowResponse(metadata);
  },
);
