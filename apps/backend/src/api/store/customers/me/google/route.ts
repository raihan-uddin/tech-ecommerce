import type { AuthenticatedMedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import {
  disconnectGoogle,
  GoogleCustomerError,
  shopperActor,
} from "../../../../../lib/google-customer";

/** DELETE /store/customers/me/google (#920): "Disconnect Google" on Profile. */
export async function DELETE(req: AuthenticatedMedusaRequest, res: MedusaResponse) {
  try {
    res.json(await disconnectGoogle(req.scope, req.auth_context.actor_id, shopperActor(req)));
  } catch (err) {
    if (!(err instanceof GoogleCustomerError)) throw err;
    res.status(err.status).json({ type: "not_allowed", code: err.code, message: err.code });
  }
}
