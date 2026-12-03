import type { AuthenticatedMedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import type { z } from "@medusajs/framework/zod";
import { assertDemandOn } from "../../../../lib/demand-settings";
import { createStockAlertWorkflow } from "../../../../workflows/demand/store-demand";
import type { StoreCreateAlert } from "../validators";

/**
 * POST /store/demand/alerts {variant_id, email, phone?, locale?}: "Notify me" (#185). No account
 * needed. The answer never says whether the email was already signed up, and holds no PII.
 * 400 when the shop turned "Notify me" off (`demand.notify_me`, #323).
 */
export async function POST(
  req: AuthenticatedMedusaRequest<z.infer<typeof StoreCreateAlert>>,
  res: MedusaResponse,
) {
  await assertDemandOn(req.scope, "notify_me");
  const { website, ...body } = req.validatedBody;
  if (!website) {
    await createStockAlertWorkflow(req.scope).run({
      input: { ...body, customer_id: customerId(req) },
    });
  }
  res.status(201).json({ ok: true });
}

export function customerId(req: AuthenticatedMedusaRequest): string | null {
  const auth = req.auth_context;
  return auth?.actor_type === "customer" && auth.actor_id ? auth.actor_id : null;
}
