import { createWorkflow, transform, WorkflowResponse } from "@medusajs/framework/workflows-sdk";
import { updatePromotionsWorkflow } from "@medusajs/medusa/core-flows";
import { recordAuditStep, type AuditActor } from "../../lib/audit/record";

type Input = {
  promotion: { id: string; code: string; status: string };
  reason: string;
  products_below: number;
  products_already_below: number;
  products_not_checked: number;
  actor: AuditActor;
};

/**
 * Switches a promotion on below the minimum margin, with the Owner's reason (issue 352). The
 * audit entry holds no cost. `margin` is taken out for readers without `cost.view` (COST_FIELDS).
 */
export const activatePromotionWorkflow = createWorkflow(
  "activate-promotion-below-margin",
  (input: Input) => {
    updatePromotionsWorkflow.runAsStep({
      input: transform({ input }, ({ input }) => ({
        promotionsData: [{ id: input.promotion.id, status: "active" as const }],
      })),
    });
    recordAuditStep(
      transform({ input }, ({ input }) => ({
        actor: input.actor,
        action: "promotions.activate",
        entity_type: "promotion",
        entity_id: input.promotion.id,
        before: { code: input.promotion.code, status: input.promotion.status },
        after: {
          code: input.promotion.code,
          status: "active",
          reason: input.reason,
          margin: {
            products_below: input.products_below,
            products_already_below: input.products_already_below,
            products_not_checked: input.products_not_checked,
          },
        },
      })),
    );
    return new WorkflowResponse(input.promotion.id);
  },
);
