import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { z } from "@medusajs/framework/zod";
import { auditActor } from "../../../../../lib/audit/actor";
import { LOOK_FIRST } from "../../../../../lib/capture-cash";
import { CASH_CHANGED } from "../../../../../lib/cash-payment";
import { recordLateCash } from "../../../../../lib/late-cash";

/** Whole taka. `payment_id`, `missing` and `recorded` as the row of `paid_less` in GET /admin/cod-cash says. */
export const LateCashBody = z
  .object({
    payment_id: z.string().min(1),
    amount: z.number().int().positive(),
    missing: z.number().int().positive(),
    recorded: z.number().int().nonnegative(),
  })
  .strict();

/**
 * POST /admin/orders/:id/late-cash {payment_id, amount, missing, recorded} (`payments.mark_paid`, issue 1965),
 * under the order's lock: money that came in after staff recorded that the customer paid less. Never
 * more than is missing. 409 with nothing recorded when the amounts changed, or `look_first` when the
 * order's balance lacks recorded money that people look at first.
 */
export async function POST(req: MedusaRequest<z.infer<typeof LateCashBody>>, res: MedusaResponse) {
  const done = await recordLateCash(req.scope, req.params.id!, req.validatedBody, auditActor(req));
  if (done === "recorded") return res.json({ recorded: req.validatedBody.amount });
  const refusal =
    done === "look_first"
      ? { code: "look_first", message: LOOK_FIRST }
      : { code: "cash_changed", message: CASH_CHANGED };
  res.status(409).json({ type: "not_allowed", ...refusal });
}
