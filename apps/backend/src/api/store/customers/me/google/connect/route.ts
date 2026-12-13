import type { AuthenticatedMedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { z } from "@medusajs/framework/zod";
import {
  connectGoogle,
  GoogleCustomerError,
  shopperActor,
} from "../../../../../../lib/google-customer";

export const ConnectBody = z.object({
  code: z.string().min(1).max(2048),
  state: z.string().min(1).max(256),
});

/**
 * POST /store/customers/me/google/connect (#920): "Connect Google" on Profile. The body is the
 * code and state Google sent back to the storefront; the provider checks them as for a sign-in.
 */
export async function POST(req: AuthenticatedMedusaRequest, res: MedusaResponse) {
  const { code, state } = req.validatedBody as z.infer<typeof ConnectBody>;
  try {
    res.json(
      await connectGoogle(
        req.scope,
        req.auth_context.actor_id,
        { query: { code, state }, url: req.url, headers: req.headers as Record<string, unknown> },
        shopperActor(req),
      ),
    );
  } catch (err) {
    if (!(err instanceof GoogleCustomerError)) throw err;
    res.status(err.status).json({ type: "not_allowed", code: err.code, message: err.code });
  }
}
