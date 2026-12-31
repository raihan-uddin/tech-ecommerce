import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { MedusaError } from "@medusajs/framework/utils";
import { auditActor } from "../../../../../lib/audit/actor";
import { joinedAt, moveBackToGuest } from "../../../../../lib/order-join-undo";

/**
 * GET /admin/orders/:id/joined-account (issue 2112): `{joined_at}`, when this order, placed
 * without signing in, joined the account it is in; null for every other order.
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  res.json({ joined_at: await joinedAt(req.scope, req.params.id!) });
}

/**
 * DELETE /admin/orders/:id/joined-account: moves the order back to the guest it came from. 409
 * with a reason and nothing changed when it cannot. Under the order's lock (middlewares.ts).
 */
export async function DELETE(req: MedusaRequest, res: MedusaResponse) {
  try {
    await moveBackToGuest(req.scope, req.params.id!, auditActor(req));
    res.json({ joined_at: null });
  } catch (err) {
    if (!(err instanceof MedusaError) || err.type !== MedusaError.Types.CONFLICT) throw err;
    res.status(409).json({ type: "not_allowed", code: "not_moved", message: err.message });
  }
}
