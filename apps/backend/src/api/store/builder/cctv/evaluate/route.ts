import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import type { z } from "@medusajs/framework/zod";
import { engine, engineInput, logUncosted } from "../../../../../lib/builder";
import type { EvaluateBody } from "../../../../../lib/builder/validators";

/** POST /store/builder/cctv/evaluate (#551): build (no picks) or check (picks) a package. */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const body = req.validatedBody as z.infer<typeof EvaluateBody>;
  const { catalogue, ctx } = await engineInput(req.scope);
  const result = engine.evaluate(body, catalogue, ctx);
  logUncosted(req.scope.resolve(ContainerRegistrationKeys.LOGGER), result, catalogue);
  res.json(result);
}
