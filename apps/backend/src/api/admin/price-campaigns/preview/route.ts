import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { z } from "@medusajs/framework/zod";
import { can, staffAccess } from "../../../../lib/rbac/guard";
import { campaignAnswer, CampaignScope, planCampaign } from "../../../../lib/price-campaign";

export const CampaignPreviewBody = CampaignScope;

/**
 * POST /admin/price-campaigns/preview {brand_ids, category_ids, product_ids, type, value}
 * (`prices.view`; issue 2391): what a campaign with this scope and discount would sell, before
 * anything is saved → `{campaign}` (lib/price-campaign.ts). Changes nothing. A POST because a
 * scope of hand-picked products does not fit in an address.
 */
export async function POST(
  req: MedusaRequest<z.infer<typeof CampaignPreviewBody>>,
  res: MedusaResponse,
) {
  const plan = await planCampaign(req.scope, req.validatedBody);
  res.json({ campaign: campaignAnswer(plan, can(staffAccess(req), "cost.view")) });
}
