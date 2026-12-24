import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import type { z } from "@medusajs/framework/zod";
import {
  evaluateSecurityPackage,
  type SecurityEvaluateBody,
} from "../../../../../lib/builder/security";

/** POST /store/builder/security/evaluate (issue 606): the door or attendance package. */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const body = req.validatedBody as z.infer<typeof SecurityEvaluateBody>;
  res.json(await evaluateSecurityPackage(req.scope, body));
}
