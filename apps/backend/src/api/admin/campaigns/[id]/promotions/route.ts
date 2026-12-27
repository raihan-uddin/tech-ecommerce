import type { AuthenticatedMedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { campaignPromotionsWorkflow } from "../../../../../workflows/promotions/campaign-promotions";

/** Medusa's own route, with our check after it (issue 2073): the core workflow has no hook. */
export async function POST(
  req: AuthenticatedMedusaRequest<{ add?: string[]; remove?: string[] }>,
  res: MedusaResponse,
) {
  const { id } = req.params as { id: string };
  const { add, remove } = req.validatedBody;
  await campaignPromotionsWorkflow(req.scope).run({ input: { id, add, remove } });
  const { data } = await req.scope.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "campaign",
    fields: req.queryConfig.fields,
    filters: { id },
  });
  res.json({ campaign: data[0] });
}
