import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { MedusaError } from "@medusajs/framework/utils";
import { z } from "@medusajs/framework/zod";
import { sendDeletionDone } from "../../../../../lib/account-deletion-request";
import { auditActor } from "../../../../../lib/audit/actor";
import { customerOpenPoints } from "../../../../../lib/customer-open-points";
import { erasePersonalData } from "../../../../../lib/personal-data";

/**
 * `confirm` is typed by the Owner in the admin, so a stray click erases nothing. `request_id` is
 * the deletion request the Owner saw, `open_points_seen` the `fingerprint` of the open points
 * the Owner ticked (issue 223).
 */
export const EraseCustomerBody = z
  .object({
    confirm: z.literal("ERASE"),
    request_id: z.string().min(1).max(100).optional(),
    open_points_seen: z.string().max(100).optional(),
  })
  .strict();

export const POINTS_NOT_SEEN =
  "This customer still has open returns, warranties or amounts. Read them and confirm first.";

/** Medusa's error handler puts its own text on every 409: the Owner has to read ours. */
export const conflict = (res: MedusaResponse, message: string) =>
  void res.status(409).json({ type: "conflict", message });

/**
 * POST /admin/customers/:id/erase {confirm: "ERASE", request_id?, open_points_seen?} (Owner only,
 * security review M2): removes the customer's personal details from the customer, addresses,
 * orders, deliveries, carts, reviews, questions, alerts and requests, and their sign-in; keeps
 * orders and amounts (docs/runbooks/personal-data-requests.md).
 * - 400 with the reason, and nothing changed, while an order is open, an online payment is under
 *   way or has no order, a checkout runs, an email to the customer is being sent, or when it takes
 *   too long.
 * - 409 while a return, a warranty or an amount is open (lib/customer-open-points.ts) and
 *   `open_points_seen` is not the fingerprint of what is open now; when `request_id` is not open any more (withdrawn or closed);
 *   and when the customer has an open request that was not sent along.
 * - 200 `{erased: {<what>: <rows>}, done_email}`: `done_email` is what became of the email to a
 *   customer who asked for this (`sent`, `failed`, `no_address`, `not_confirmed`), null without a request.
 * The audit entry (who, when; no personal data) commits together with the erase.
 */
export async function POST(
  req: MedusaRequest<z.infer<typeof EraseCustomerBody>>,
  res: MedusaResponse,
) {
  const id = req.params.id!;
  const { request_id, open_points_seen } = req.validatedBody;
  const points = await customerOpenPoints(req.scope, id);
  if (!points.open_orders.length && points.fingerprint && points.fingerprint !== open_points_seen) {
    return conflict(res, POINTS_NOT_SEEN);
  }
  let done: Awaited<ReturnType<typeof erasePersonalData>>;
  try {
    done = await erasePersonalData(req.scope, id, {
      actor: auditActor(req),
      requestId: request_id,
    });
  } catch (err) {
    if (!(err instanceof MedusaError) || err.type !== MedusaError.Types.CONFLICT) throw err;
    return conflict(res, err.message);
  }
  const { erased, request } = done;
  res.json({
    erased,
    done_email: request ? await sendDeletionDone(req.scope, request) : null,
  });
}
