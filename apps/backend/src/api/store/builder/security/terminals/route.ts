import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import type { z } from "@medusajs/framework/zod";
import { engineInput } from "../../../../../lib/builder";
import { securityTerminals, type SecurityEvaluateBody } from "../../../../../lib/builder/security";

/** POST /store/builder/security/terminals (issue 609): the devices of step 2 for these answers. */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const body = req.validatedBody as z.infer<typeof SecurityEvaluateBody>;
  const { catalogue, ctx } = await engineInput(req.scope);
  res.json({ options: securityTerminals(body, catalogue, ctx) });
}
