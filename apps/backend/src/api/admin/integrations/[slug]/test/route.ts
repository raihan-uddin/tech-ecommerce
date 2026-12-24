import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { MedusaError } from "@medusajs/framework/utils";
import { auditActor } from "../../../../../lib/audit/actor";
import { recordAudit } from "../../../../../lib/audit/record";
import { withConnectorLock } from "../../../../../lib/connector-lock";
import { activeProvider } from "../../../../../lib/courier-api/booking";
import { CourierError } from "../../../../../lib/courier-api/provider";
import { INTEGRATIONS_MODULE } from "../../../../../modules/integrations";
import type IntegrationsModuleService from "../../../../../modules/integrations/service";

/**
 * POST /admin/integrations/:slug/test (`integrations.keys.edit`): "Test connection" for a
 * courier that is switched on. Makes one harmless call with the saved keys (nothing is booked)
 * and saves the result on the connector (`last_test_*`). 400 for a connector without a test or
 * one that is off. Audited with the slug and the result only.
 */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const slug = req.params.slug!;
  const provider = await activeProvider(req.scope, slug);
  if (!provider?.check) {
    throw new MedusaError(
      MedusaError.Types.INVALID_DATA,
      "Nothing to test: save every key and switch the courier on first.",
    );
  }
  let message: string | null = null;
  try {
    await provider.check();
  } catch (err) {
    if (!(err instanceof CourierError)) throw err;
    message = err.message;
  }
  const service = req.scope.resolve<IntegrationsModuleService>(INTEGRATIONS_MODULE);
  await withConnectorLock(req.scope, slug, () => service.saveTest(slug, !message, message));
  await recordAudit(req.scope, {
    actor: auditActor(req),
    action: "integration.test",
    entity_type: "integration_connector",
    entity_id: slug,
    after: { ok: !message },
  });
  res.json({ integration: await service.view(slug) });
}
