import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { MedusaError } from "@medusajs/framework/utils";
import { auditActor } from "../../../../../../lib/audit/actor";
import { withConnectorLock } from "../../../../../../lib/connector-lock";
import { connectorView, refreshStorefront } from "../../../../../../lib/integrations/admin";
import { whileNoRefundIsOpen } from "../../../../../../lib/payments/gateway-refunds";
import {
  assertNobodyIsPaying,
  SWITCH_OFF_FIRST,
} from "../../../../../../lib/payments/open-sessions";
import { removeConnectorKeyWorkflow } from "../../../../../../workflows/integrations/remove-connector-key";

/** Shown in the admin (Bangla: admin/lib/sdk.ts). */
const BLOCKED = {
  switch_off: SWITCH_OFF_FIRST,
  in_use:
    "This connection is in use. Save a new key instead, or empty one of its required text boxes and save first.",
};

/**
 * DELETE /admin/integrations/:slug/secrets/:field (same permission as changing the connector):
 * removes one saved key. Refused while the connection needs it (`keyRemoval`) and, for a payment
 * gateway, for 24 hours after its newest unfinished payment was opened and while it
 * is not known whether a refund was sent. Audited by the
 * workflow with the field's name only; removing a key that is already gone changes nothing.
 */
export async function DELETE(req: MedusaRequest, res: MedusaResponse) {
  const { slug, field } = req.params as { slug: string; field: string };
  await withConnectorLock(req.scope, slug, async () => {
    const saved = (await connectorView(req.scope, slug)).fields.find(
      (f) => f.key === field && f.secret,
    );
    if (!saved) throw new MedusaError(MedusaError.Types.NOT_FOUND, "Unknown key");
    if (!saved.removal) return;
    if (saved.removal !== "ok") {
      throw new MedusaError(MedusaError.Types.NOT_ALLOWED, BLOCKED[saved.removal]);
    }
    // A payment gateway: without its keys a customer's payment could not be confirmed.
    await assertNobodyIsPaying(req.scope, slug);
    await whileNoRefundIsOpen(slug, () =>
      removeConnectorKeyWorkflow(req.scope).run({
        input: { slug, field, actor: auditActor(req) },
      }),
    );
    refreshStorefront(req.scope, slug);
  });
  res.json({ integration: await connectorView(req.scope, slug) });
}
