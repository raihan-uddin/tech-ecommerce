import type { AuthenticatedMedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { z } from "@medusajs/framework/zod";
import { checkConnectGrant, notifyLoginAdded } from "../../../../../../lib/google-connect-grant";
import {
  connectGoogle,
  customerLogins,
  GoogleCustomerError,
  shopperActor,
} from "../../../../../../lib/google-customer";
import { joinInBackground } from "../../../../../../lib/order-join";
import { GOOGLE } from "../../../../../../modules/auth-google/service";

export const ConnectBody = z.object({
  code: z.string().min(1).max(2048),
  state: z.string().min(1).max(256),
  // From POST /store/customers/me/google/connect-grant (issue 1557): the password was checked.
  grant: z.string().min(1).max(512),
});

/**
 * POST /store/customers/me/google/connect (#920): "Connect Google" on Profile. The body is the
 * code and state Google sent back to the storefront; the provider checks them as for a sign-in.
 * It also needs the grant from the password step (issue 1557): 403 `reauth_required` without a
 * valid one. A new connect is emailed to the account's address.
 */
export async function POST(req: AuthenticatedMedusaRequest, res: MedusaResponse) {
  const { code, state, grant } = req.validatedBody as z.infer<typeof ConnectBody>;
  const customerId = req.auth_context.actor_id;
  if (!(await checkConnectGrant(req.scope, customerId, grant))) {
    res.status(403).json({
      type: "not_allowed",
      code: "reauth_required",
      message: "Enter your password to connect Google.",
    });
    return;
  }
  try {
    const before = (await customerLogins(req.scope, customerId)).some((l) => l.provider === GOOGLE);
    const out = await connectGoogle(
      req.scope,
      customerId,
      { query: { code, state }, url: req.url, headers: req.headers as Record<string, unknown> },
      grant,
      shopperActor(),
    );
    if (!before) await notifyLoginAdded(req.scope, customerId);
    joinInBackground(res, req.scope, customerId, "google_changed");
    res.json(out);
  } catch (err) {
    if (!(err instanceof GoogleCustomerError)) throw err;
    res.status(err.status).json({ type: "not_allowed", code: err.code, message: err.code });
  }
}
