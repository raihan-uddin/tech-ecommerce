import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { z } from "@medusajs/framework/zod";
import { auditActor } from "../../../../../lib/audit/actor";
import { setVariantCostWorkflow } from "../../../../../workflows/pricing/set-variant-cost";

export const SetCostBody = z.object({ cost_amount: z.number().int().min(0) }).strict();

/** POST /admin/variants/:id/cost {cost_amount} (`cost.edit`): whole taka; audited. */
export async function POST(req: MedusaRequest<z.infer<typeof SetCostBody>>, res: MedusaResponse) {
  const { result } = await setVariantCostWorkflow(req.scope).run({
    input: {
      variant_id: req.params.id!,
      cost_amount: req.validatedBody.cost_amount,
      actor: auditActor(req),
    },
  });
  res.json({ variant_id: result.variant_id, cost_amount: result.cost_amount });
}
