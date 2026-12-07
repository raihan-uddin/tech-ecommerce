import type { AuthenticatedMedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import type { z } from "@medusajs/framework/zod";
import { demandProducts, OWN_DEMAND_LIMIT, ownAlertView } from "../../../../lib/customer-demand";
import { assertDemandOn } from "../../../../lib/demand-settings";
import { DEMAND_MODULE } from "../../../../modules/demand";
import type DemandModuleService from "../../../../modules/demand/service";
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

/**
 * GET /store/demand/alerts: the signed-in customer's own alerts, newest first (issue 925).
 * Waiting ones and the ones already answered; cancelled ones are left out. No contact details.
 */
export async function GET(req: AuthenticatedMedusaRequest, res: MedusaResponse) {
  const rows = await req.scope.resolve<DemandModuleService>(DEMAND_MODULE).listStockAlerts(
    {
      customer_id: req.auth_context.actor_id,
      status: ["active", "sending", "notified", "failed"],
    },
    { take: OWN_DEMAND_LIMIT, order: { created_at: "DESC" } },
  );
  const products = await demandProducts(
    req.scope,
    rows.map((r) => r.product_id),
  );
  res.json({ alerts: rows.map((r) => ownAlertView(r, products)) });
}

export function customerId(req: AuthenticatedMedusaRequest): string | null {
  const auth = req.auth_context;
  return auth?.actor_type === "customer" && auth.actor_id ? auth.actor_id : null;
}
