import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { MedusaError } from "@medusajs/framework/utils";
import { z } from "@medusajs/framework/zod";
import { auditActor } from "../../../../lib/audit/actor";
import { INTEGRATIONS_MODULE } from "../../../../modules/integrations";
import type IntegrationsModuleService from "../../../../modules/integrations/service";
import { updateConnectorWorkflow } from "../../../../workflows/integrations/update-connector";

/** Field keys and values are checked by the workflow against catalog.ts. */
export const UpdateConnectorBody = z
  .object({ values: z.record(z.string(), z.string().max(1000)) })
  .strict();

async function view(req: MedusaRequest) {
  const v = await req.scope
    .resolve<IntegrationsModuleService>(INTEGRATIONS_MODULE)
    .view(req.params.slug!);
  if (!v) throw new MedusaError(MedusaError.Types.NOT_FOUND, "Unknown integration");
  return v;
}

/** GET /admin/integrations/:slug (`integrations.keys.view_status`): secrets masked `••••1234`. */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  res.json({ integration: await view(req) });
}

/**
 * POST /admin/integrations/:slug {values} (`integrations.keys.edit`). A blank secret keeps the
 * stored value; a blank non-secret field clears it. Audited without secret values.
 */
export async function POST(
  req: MedusaRequest<z.infer<typeof UpdateConnectorBody>>,
  res: MedusaResponse,
) {
  await updateConnectorWorkflow(req.scope).run({
    input: { slug: req.params.slug!, values: req.validatedBody.values, actor: auditActor(req) },
  });
  res.json({ integration: await view(req) });
}
