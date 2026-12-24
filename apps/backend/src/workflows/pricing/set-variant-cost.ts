import { ContainerRegistrationKeys, MedusaError } from "@medusajs/framework/utils";
import {
  createStep,
  createWorkflow,
  StepResponse,
  transform,
  WorkflowResponse,
} from "@medusajs/framework/workflows-sdk";
import { recordAuditStep, type AuditActor } from "../../lib/audit/record";
import { catalogueChanged } from "../../lib/builder/catalogue-version";
import { PRICING_EXTRAS_MODULE } from "../../modules/pricing-extras";
import type PricingExtrasModuleService from "../../modules/pricing-extras/service";

// Cost price (`cost.edit`, Owner only; modules-and-apis §1.2). Audited fail-closed (#294).

type Input = { variant_id: string; cost_amount: number; actor: AuditActor };

const setCostStep = createStep(
  "set-variant-cost",
  async ({ variant_id, cost_amount, actor }: Input, { container }) => {
    const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
      entity: "product_variant",
      fields: ["id"],
      filters: { id: variant_id },
    });
    if (!data.length) throw new MedusaError(MedusaError.Types.NOT_FOUND, "Variant not found");

    const pricing = container.resolve<PricingExtrasModuleService>(PRICING_EXTRAS_MODULE);
    const [current] = await pricing.listVariantCosts({ variant_id });
    const previous = current
      ? {
          cost_amount: Number(current.cost_amount),
          source: current.source,
          updated_by: current.updated_by,
        }
      : null;
    if (current) {
      await pricing.updateVariantCosts({
        id: current.id,
        cost_amount,
        source: "manual",
        updated_by: actor.user_id,
      });
    } else {
      await pricing.createVariantCosts({
        variant_id,
        cost_amount,
        source: "manual",
        updated_by: actor.user_id,
      });
    }
    catalogueChanged(); // the Package Builder's margin guard reads the cost (issue 1582)
    return new StepResponse({ variant_id, cost_amount, previous }, { variant_id, previous });
  },
  async (undo, { container }) => {
    if (!undo) return;
    const pricing = container.resolve<PricingExtrasModuleService>(PRICING_EXTRAS_MODULE);
    const [row] = await pricing.listVariantCosts({ variant_id: undo.variant_id });
    if (!row) return;
    if (undo.previous) {
      await pricing.updateVariantCosts({ id: row.id, ...undo.previous });
    } else {
      await pricing.deleteVariantCosts(row.id);
    }
    catalogueChanged();
  },
);

export const setVariantCostWorkflow = createWorkflow("set-variant-cost", (input: Input) => {
  const result = setCostStep(input);
  recordAuditStep(
    transform({ input, result }, ({ input, result }) => ({
      actor: input.actor,
      action: "cost.update",
      entity_type: "product_variant",
      entity_id: result.variant_id,
      before: result.previous ? { cost_amount: result.previous.cost_amount } : null,
      after: { cost_amount: result.cost_amount },
    })),
  );
  return new WorkflowResponse(result);
});
