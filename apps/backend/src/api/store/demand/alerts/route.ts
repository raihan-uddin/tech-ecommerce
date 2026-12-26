import type { AuthenticatedMedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import type { z } from "@medusajs/framework/zod";
import {
  demandProducts,
  OWN_DEMAND_LIMIT,
  ownAlertView,
  ownPriceAlertView,
} from "../../../../lib/customer-demand";
import { alertOwner } from "../../../../lib/alert-emails";
import { assertDemandOn } from "../../../../lib/demand-settings";
import { DEMAND_MODULE } from "../../../../modules/demand";
import type DemandModuleService from "../../../../modules/demand/service";
import { createStockAlertWorkflow } from "../../../../workflows/demand/store-demand";
import type { StoreCreateAlert } from "../validators";

/**
 * POST /store/demand/alerts {variant_id, email, phone?, locale?}: "Notify me" (#185). No account
 * needed; a signed-in customer's alert goes to the account's email (issue 1718). The answer never
 * says whether the email was already signed up, stopped alert emails or had its new alerts for the
 * day, and holds no PII.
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
      input: { ...body, ...(await alertOwner(req.scope, customerId(req), body.email)) },
    });
  }
  res.status(201).json({ ok: true });
}

/**
 * GET /store/demand/alerts: the signed-in customer's own alerts, newest first (issue 925).
 * Waiting ones and the ones already answered; cancelled ones are left out. No contact details.
 * `price_alerts` are their price alerts (issue 905), the same way, each with its `target_amount`.
 */
export async function GET(req: AuthenticatedMedusaRequest, res: MedusaResponse) {
  const demand = req.scope.resolve<DemandModuleService>(DEMAND_MODULE);
  const own = {
    customer_id: req.auth_context.actor_id,
    status: ["active", "sending", "notified", "failed"],
  };
  const page = { take: OWN_DEMAND_LIMIT, order: { created_at: "DESC" } } as const;
  const [rows, priceRows] = await Promise.all([
    demand.listStockAlerts(own, page),
    demand.listPriceAlerts(own, page),
  ]);
  const products = await demandProducts(
    req.scope,
    [...rows, ...priceRows].map((r) => r.product_id),
  );
  res.json({
    alerts: rows.map((r) => ownAlertView(r, products)),
    price_alerts: priceRows.map((r) => ownPriceAlertView(r, products)),
  });
}

export function customerId(req: AuthenticatedMedusaRequest): string | null {
  const auth = req.auth_context;
  return auth?.actor_type === "customer" && auth.actor_id ? auth.actor_id : null;
}
