import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import {
  createPromotionsWorkflow,
  deleteCampaignsWorkflow,
  updateCampaignsWorkflow,
  updatePromotionsWorkflow,
} from "@medusajs/medusa/core-flows";
import { refuseDeliveryClash } from "../../lib/delivery-promotions";

// One active promotion on delivery at a time (issue 2073). Every way the admin saves one or changes
// its dates, except taking it out of a campaign: that workflow has no hook
// (../promotions/campaign-promotions.ts).

const ids = (rows: { id: string }[]) => rows.map((row) => row.id);

async function refuseCampaigns(container: MedusaContainer, campaign_id: string[]) {
  const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "promotion",
    fields: ["id"],
    filters: { campaign_id },
  });
  await refuseDeliveryClash(container, ids(data));
}

// A new one is checked before it is saved too (middlewares.ts); here for two at the same moment.
createPromotionsWorkflow.hooks.promotionsCreated(({ promotions }, { container }) =>
  refuseDeliveryClash(container, ids(promotions)),
);

updatePromotionsWorkflow.hooks.promotionsUpdated(({ promotions }, { container }) =>
  refuseDeliveryClash(container, ids(promotions)),
);

updateCampaignsWorkflow.hooks.campaignsUpdated(({ campaigns }, { container }) =>
  refuseCampaigns(container, ids(campaigns)),
);

// The promotions of a deleted campaign stay, without dates.
deleteCampaignsWorkflow.hooks.campaignsDeleted(({ ids: deleted }, { container }) =>
  refuseCampaigns(container, deleted),
);
