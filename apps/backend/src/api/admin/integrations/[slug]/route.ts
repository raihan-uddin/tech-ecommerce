import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { MedusaError } from "@medusajs/framework/utils";
import { z } from "@medusajs/framework/zod";
import { syncAccessGroup } from "../../../../lib/staff/cf-access";
import { connectorChanges } from "../../../../lib/connector-changes";
import { auditActor } from "../../../../lib/audit/actor";
import { withConnectorLock } from "../../../../lib/connector-lock";
import { connectorView, refreshStorefront } from "../../../../lib/integrations/admin";
import { whileNoRefundIsOpen } from "../../../../lib/payments/gateway-refunds";
import {
  assertNobodyIsPaying,
  stopsPaymentChecks,
  SWITCH_OFF_FIRST,
} from "../../../../lib/payments/open-sessions";
import { INTEGRATIONS_MODULE } from "../../../../modules/integrations";
import { connectorDef } from "../../../../modules/integrations/catalog";
import type IntegrationsModuleService from "../../../../modules/integrations/service";
import { tellOwnersBefore } from "../../../../jobs/settings-notice";
import { prepareValues, withPatch } from "../../../../modules/integrations/service";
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

/** GET /admin/integrations/:slug (`integrations.keys.view_status`): secrets masked `••••1234`. */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  res.json({ integration: await connectorView(req.scope, req.params.slug!) });
}

/**
 * POST /admin/integrations/:slug {values} (`integrations.keys.edit`, plus the connector's
 * `edit_requires`, checked by connectorGuard). A blank secret keeps the stored value; a blank
 * non-secret field clears it. Emptying a payment gateway's store id or username, or swapping
 * sandbox and live, needs the gateway switched off in an earlier save, and is refused while a
 * customer may still be paying or it is not known whether a refund was sent. Secrets are encrypted here, before the workflow. Audited by the workflow with field names only (self-audited: core-writes skips it).
 */
export async function POST(
  req: MedusaRequest<z.infer<typeof UpdateConnectorBody>>,
  res: MedusaResponse,
) {
  const slug = req.params.slug!;
  const def = connectorDef(slug);
  if (!def) throw new MedusaError(MedusaError.Types.NOT_FOUND, "Unknown integration");
  const stored = await req.scope
    .resolve<IntegrationsModuleService>(INTEGRATIONS_MODULE)
    .getRow(slug);
  const { settings, secrets, errors } = prepareValues(
    slug,
    def,
    req.validatedBody.values,
    stored?.settings ?? {},
  );
  // One at a time, so that the admin can show it in বাংলা.
  if (errors[0]) throw new MedusaError(MedusaError.Types.INVALID_DATA, errors[0]);

  // One change to a connector at a time; 409 "try again" when another one keeps it busy.
  await withConnectorLock(req.scope, slug, async () => {
    const row = await req.scope
      .resolve<IntegrationsModuleService>(INTEGRATIONS_MODULE)
      .getRow(slug);
    if (slug === "email") {
      // Still over the connection and with the sender as they are: afterwards it may send nothing
      // any more. Also for another sender name or reply-to, which the email service may refuse.
      const before = row?.settings ?? {};
      const after = withPatch(before, settings);
      await tellOwnersBefore(
        req.scope,
        connectorChanges("email", before, after, Object.keys(secrets)),
        auditActor(req).user_id,
      );
    }
    const save = () =>
      updateConnectorWorkflow(req.scope).run({
        input: { slug, settings, secrets, actor: auditActor(req) },
      });
    if (stopsPaymentChecks(def, row?.settings ?? null, settings)) {
      // On: a customer could start a payment right after the check below.
      if (row?.settings?.enabled === "on") {
        throw new MedusaError(MedusaError.Types.NOT_ALLOWED, SWITCH_OFF_FIRST);
      }
      await assertNobodyIsPaying(req.scope, slug);
      await whileNoRefundIsOpen(slug, save);
    } else await save();
  });
  refreshStorefront(req.scope, slug);
  // Cloudflare Access staff sync: run it now, so staff see at once whether the token works.
  const access_sync =
    slug === "cloudflare_access"
      ? await syncAccessGroup(req.scope, { actor: auditActor(req) })
      : undefined;
  res.json({
    integration: await connectorView(req.scope, slug),
    ...(access_sync ? { access_sync } : {}),
  });
}
