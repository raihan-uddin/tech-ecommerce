import { createStep, createWorkflow } from "@medusajs/framework/workflows-sdk";
import { addOrRemoveCampaignPromotionsWorkflow } from "@medusajs/medusa/core-flows";
import { refuseDeliveryClash } from "../../lib/delivery-promotions";

type Input = { id: string; add?: string[]; remove?: string[] };

const refuseClashStep = createStep("refuse-delivery-clash", (input: Input, { container }) =>
  refuseDeliveryClash(container, input.remove ?? []),
);

/** Out of its campaign a promotion has no dates any more, so it can meet another (issue 2073). */
export const campaignPromotionsWorkflow = createWorkflow("campaign-promotions", (input: Input) => {
  addOrRemoveCampaignPromotionsWorkflow.runAsStep({ input });
  refuseClashStep(input);
});
