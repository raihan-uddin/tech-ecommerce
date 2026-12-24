import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { ContainerRegistrationKeys, MedusaError } from "@medusajs/framework/utils";
import { z } from "@medusajs/framework/zod";
import { syncAccessGroup } from "../../../../lib/staff/cf-access";
import { auditActor } from "../../../../lib/audit/actor";
import { withConnectorLock } from "../../../../lib/connector-lock";
import { revalidateStorefront } from "../../../../lib/settings/revalidate";
import { INTEGRATIONS_MODULE } from "../../../../modules/integrations";
import { connectorDef } from "../../../../modules/integrations/catalog";
import type IntegrationsModuleService from "../../../../modules/integrations/service";
import { prepareValues } from "../../../../modules/integrations/service";
import { updateConnectorWorkflow } from "../../../../workflows/integrations/update-connector";

/**
 * Field keys and values are checked against catalog.ts by `prepareValues`, each with its own
 * limit. This outer cap fits a Google service account JSON key (about 2.4 KB, issue 587).
 */
export const UpdateConnectorBody = z
  .object({
    values: z.record(z.string(), z.string().max(10_000)).refine((v) => Object.keys(v).length <= 20),
  })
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
 * POST /admin/integrations/:slug {values} (`integrations.keys.edit`, plus the connector's
 * `edit_requires`, checked by connectorGuard). A blank secret keeps the stored value; a blank non-secret field clears it. Secrets are encrypted here, before the
 * workflow. Audited by the workflow with field names only (self-audited: core-writes skips it).
 */
export async function POST(
  req: MedusaRequest<z.infer<typeof UpdateConnectorBody>>,
  res: MedusaResponse,
) {
  const slug = req.params.slug!;
  const def = connectorDef(slug);
  if (!def) throw new MedusaError(MedusaError.Types.NOT_FOUND, "Unknown integration");
  const { settings, secrets, errors } = prepareValues(slug, def, req.validatedBody.values);
  if (errors.length) throw new MedusaError(MedusaError.Types.INVALID_DATA, errors.join("; "));

  // One change to a connector at a time; 409 "try again" when another one keeps it busy.
  await withConnectorLock(req.scope, slug, () =>
    updateConnectorWorkflow(req.scope).run({
      input: { slug, settings, secrets, actor: auditActor(req) },
    }),
  );
  // The storefront reads the GA4 id and the payment marks of the gateways switched on (issue 945)
  // via GET /store/settings/storefront (cache tag `settings`).
  if (def.category === "analytics" || def.category === "payments") {
    void revalidateStorefront(["settings"], req.scope.resolve(ContainerRegistrationKeys.LOGGER));
  }
  // Cloudflare Access staff sync: run it now, so staff see at once whether the token works.
  const access_sync =
    slug === "cloudflare_access"
      ? await syncAccessGroup(req.scope, { actor: auditActor(req) })
      : undefined;
  res.json({ integration: await view(req), ...(access_sync ? { access_sync } : {}) });
}
