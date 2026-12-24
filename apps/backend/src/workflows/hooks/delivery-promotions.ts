import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import {
  createPromotionsWorkflow,
  updateCampaignsWorkflow,
  updatePromotionsWorkflow,
} from "@medusajs/medusa/core-flows";
import { refuseDeliveryClash } from "../../lib/delivery-promotions";

// One active promotion on delivery at a time (issue 2073). Every way the admin saves one, except
// taking it out of a campaign: that workflow has no hook (../promotions/campaign-promotions.ts).

createPromotionsWorkflow.hooks.promotionsCreated(({ promotions }, { container }) =>
  refuseDeliveryClash(
    container,
    promotions.map((p) => p.id),
  ),
);

updatePromotionsWorkflow.hooks.promotionsUpdated(({ promotions }, { container }) =>
  refuseDeliveryClash(
    container,
    promotions.map((p) => p.id),
  ),
);

updateCampaignsWorkflow.hooks.campaignsUpdated(async ({ campaigns }, { container }) => {
  const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "promotion",
    fields: ["id"],
    filters: { campaign_id: campaigns.map((c) => c.id) },
  });
  await refuseDeliveryClash(
    container,
    data.map((p) => p.id),
  );
});
