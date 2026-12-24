import type { AuthenticatedMedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { z } from "@medusajs/framework/zod";
import { GoogleCustomerError, googleCustomer, shopperActor } from "../../../../lib/google-customer";
import { joinGuestOrdersLater } from "../../../../lib/order-join";

export const GoogleCustomerBody = z.object({
  /** The shopper saw "By continuing you agree to the terms" next to the Google button. */
  terms_accepted: z.boolean().optional(),
});

/**
 * POST /store/customers/google (#920): finds, links or creates the customer for a Google login
 * token (lib/google-customer.ts). The storefront then refreshes the token (POST
 * /auth/token/refresh) to get one that carries the customer.
 */
export async function POST(req: AuthenticatedMedusaRequest, res: MedusaResponse) {
  const body = (req.validatedBody ?? {}) as z.infer<typeof GoogleCustomerBody>;
  try {
    const result = await googleCustomer(req.scope, req.auth_context.auth_identity_id, {
      termsAccepted: body.terms_accepted === true,
      actor: shopperActor(),
    });
    // A sign-in: orders this customer placed without signing in join the account (issue 2112).
    joinGuestOrdersLater(req, res, result.customer_id, "sign_in");
    res.json(result);
  } catch (err) {
    if (!(err instanceof GoogleCustomerError)) throw err;
    res.status(err.status).json({ type: "not_allowed", code: err.code, message: err.code });
  }
}
