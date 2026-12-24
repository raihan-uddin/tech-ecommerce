import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { auditActor } from "../../../../lib/audit/actor";
import { unequalDeliveryPrices } from "../../../../lib/delivery-prices";
import { readFreeDelivery } from "../../../../lib/free-delivery";
import { revalidateStorefront } from "../../../../lib/settings/revalidate";
import { validateDelivery } from "../../../../lib/settings/schemas";
import { updateFreeDeliveryWorkflow } from "../../../../workflows/settings/update-free-delivery";

// Free home delivery (issue 964). Same shape as the other settings routes, but nothing is stored
// in `shop_settings`: the amount is read from and written to the home-delivery shipping options'
// prices (lib/free-delivery.ts), the same data Medusa's shipping-option screen edits.

/**
 * GET /admin/settings/delivery → {key, value: {free_over}, unequal_prices} (`settings.view`).
 * `unequal_prices`: the options whose "Price BDT" and "Price Bangladesh" differ.
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  res.json({
    key: "delivery",
    value: { free_over: await readFreeDelivery(req.scope) },
    unequal_prices: await unequalDeliveryPrices(req.scope),
  });
}

/**
 * POST /admin/settings/delivery {value: {free_over}} (`settings.edit`): a whole amount from 1, or
 * null for no free delivery (400 otherwise). Audited as `settings.delivery.update`; live on the
 * shop at once.
 */
export async function POST(req: MedusaRequest<{ value?: unknown }>, res: MedusaResponse) {
  const check = validateDelivery(req.body?.value);
  if (!check.ok) {
    res.status(400).json({ type: "invalid_data", message: check.error });
    return;
  }
  await updateFreeDeliveryWorkflow(req.scope).run({
    input: { free_over: check.value.free_over, actor: auditActor(req) },
  });
  void revalidateStorefront(["settings"], req.scope.resolve(ContainerRegistrationKeys.LOGGER));
  res.json({ key: "delivery", value: { free_over: await readFreeDelivery(req.scope) } });
}
