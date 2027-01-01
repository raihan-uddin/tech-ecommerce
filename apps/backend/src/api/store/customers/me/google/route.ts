import type { AuthenticatedMedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import {
  disconnectGoogle,
  GoogleCustomerError,
  shopperActor,
} from "../../../../../lib/google-customer";
import { joinInBackground } from "../../../../../lib/order-join";

/** DELETE /store/customers/me/google (#920): "Disconnect Google" on Profile. */
export async function DELETE(req: AuthenticatedMedusaRequest, res: MedusaResponse) {
  try {
    const customerId = req.auth_context.actor_id;
    const out = await disconnectGoogle(req.scope, customerId, shopperActor());
    joinInBackground(res, req.scope, customerId, "google_changed");
    res.json(out);
  } catch (err) {
    if (!(err instanceof GoogleCustomerError)) throw err;
    res.status(err.status).json({ type: "not_allowed", code: err.code, message: err.code });
  }
}
