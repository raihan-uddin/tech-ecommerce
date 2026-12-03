import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { MedusaError } from "@medusajs/framework/utils";
import { z } from "@medusajs/framework/zod";
import { auditActor } from "../../../../lib/audit/actor";
import { INTEGRATIONS_MODULE } from "../../../../modules/integrations";
import type IntegrationsModuleService from "../../../../modules/integrations/service";
import { updateConnectorWorkflow } from "../../../../workflows/integrations/update-connector";

/** Connector-specific fields are checked by the workflow against catalog.ts. */
export const UpdateConnectorBody = z
  .object({
    enabled: z.boolean().optional(),
    environment: z.enum(["sandbox", "live"]).optional(),
    settings: z.record(z.string(), z.unknown()).optional(),
    // Write-only: a string sets the secret, null clears it, a missing field keeps it.
    credentials: z.record(z.string(), z.string().trim().min(1).max(500).nullable()).optional(),
  })
  .strict();

async function view(req: MedusaRequest) {
  const v = await req.scope
    .resolve<IntegrationsModuleService>(INTEGRATIONS_MODULE)
    .view(req.params.slug!);
  if (!v) throw new MedusaError(MedusaError.Types.NOT_FOUND, "Unknown integration");
  return v;
}

/** GET /admin/integrations/:slug (`integrations.keys.view_status`): secrets as set / last 4. */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  res.json({ integration: await view(req) });
}

/** POST /admin/integrations/:slug (`integrations.keys.edit`): audited without secret values. */
export async function POST(
  req: MedusaRequest<z.infer<typeof UpdateConnectorBody>>,
  res: MedusaResponse,
) {
  await updateConnectorWorkflow(req.scope).run({
    input: { slug: req.params.slug!, patch: req.validatedBody, actor: auditActor(req) },
  });
  res.json({ integration: await view(req) });
}
