import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { z } from "@medusajs/framework/zod";
import { can, staffAccess } from "../../../../lib/rbac/guard";
import { campaignAnswer, CampaignPreview, planCampaign } from "../../../../lib/price-campaign";

export const CampaignPreviewBody = CampaignPreview;

/**
 * POST /admin/price-campaigns/preview {brand_ids, category_ids, product_ids, type, value}
 * [include_below_margin] (`prices.view` with `cost.view`; the Owner alone may include products
 * below the margin, as the save does; issue 2391): what a campaign with this scope and discount would sell, before
 * anything is saved → `{campaign}` (lib/price-campaign.ts). Changes nothing. A POST because a
 * scope of hand-picked products does not fit in an address.
 */
export async function POST(
  req: MedusaRequest<z.infer<typeof CampaignPreviewBody>>,
  res: MedusaResponse,
) {
  const { include_below_margin, ...scope } = req.validatedBody;
  const plan = await planCampaign(req.scope, scope, {
    includeBelowMargin: include_below_margin === true,
  });
  res.json({ campaign: campaignAnswer(plan, can(staffAccess(req), "cost.view")) });
}
