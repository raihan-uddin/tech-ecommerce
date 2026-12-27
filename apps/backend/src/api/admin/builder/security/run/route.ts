import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { z } from "@medusajs/framework/zod";
import { evaluateSecurityPackage, SecurityEvaluateBody } from "../../../../../lib/builder/security";
import { draftBuilderSettings } from "../../../../../lib/builder-settings";

const SecurityTestBody = z.strictObject({
  settings: z.unknown().optional(),
  evaluate: SecurityEvaluateBody,
});

/**
 * POST /admin/builder/security/run (`settings.view` or `builder.edit`, issue 606): "Test a build"
 * for the Security builder, as `cctv/run` does for the cameras: the shop's own rules on today's
 * catalogue with the settings on the screen; nothing is saved. Works while `security_builder` is
 * off, so staff can set it up first. Body `{ settings?, evaluate }` → `{ result: SecurityResult }`.
 */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const body = SecurityTestBody.safeParse(req.body);
  if (!body.success) {
    res.status(400).json({ type: "invalid_data", message: z.prettifyError(body.error) });
    return;
  }
  const { draft, problem } = await draftBuilderSettings(req.scope, body.data.settings);
  if (problem) {
    res.status(400).json({ type: "invalid_data", message: problem });
    return;
  }
  res.json({ result: await evaluateSecurityPackage(req.scope, body.data.evaluate, draft) });
}
