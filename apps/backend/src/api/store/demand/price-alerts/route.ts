import type { AuthenticatedMedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import type { z } from "@medusajs/framework/zod";
import { assertDemandOn } from "../../../../lib/demand-settings";
import { createPriceAlertWorkflow } from "../../../../workflows/demand/price-alerts";
import { customerId } from "../alerts/route";
import type { StoreCreatePriceAlert } from "../validators";

/**
 * POST /store/demand/price-alerts {variant_id, email, target_amount, locale?}: "tell me when the
 * price drops to this" (issue 905). No account needed; a signed-in customer's alert is theirs
 * (`customer_id`). One email, when the variant's shown price is at or below `target_amount`
 * (whole taka, below the price now). The answer never says whether the email already had an
 * alert, and holds no PII. 400 when the shop turned alerts off (`demand.notify_me`).
 */
export async function POST(
  req: AuthenticatedMedusaRequest<z.infer<typeof StoreCreatePriceAlert>>,
  res: MedusaResponse,
) {
  await assertDemandOn(req.scope, "notify_me");
  const { website, ...body } = req.validatedBody;
  if (!website) {
    await createPriceAlertWorkflow(req.scope).run({
      input: { ...body, customer_id: customerId(req) },
    });
  }
  res.status(201).json({ ok: true });
}
