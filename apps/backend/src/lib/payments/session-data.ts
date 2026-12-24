import type { MedusaNextFunction, MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { isGatewayProvider } from "./gateways";

const isRecord = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === "object" && !Array.isArray(v);

/**
 * A payment session's `data` in a store answer: the gateway's page while an online payment is
 * pending, nothing in any other state, for any other provider or any other key.
 */
export function publicSessionData(session: Record<string, unknown>): { redirect_url?: string } {
  const { data, provider_id, status } = session;
  if (status !== "pending" || !isGatewayProvider(provider_id) || !isRecord(data)) return {};
  return typeof data.redirect_url === "string" ? { redirect_url: data.redirect_url } : {};
}

/** What the storefront may send when a payment starts: text for the gateway's own page. */
const START_KEYS = ["locale", "shopper"];

/** Store middleware on POST …/payment-sessions: every other key of `data` is dropped. */
export function sessionStartData(
  req: MedusaRequest,
  _res: MedusaResponse,
  next: MedusaNextFunction,
) {
  // Before or after Medusa's own body validation: clean whichever body the handler reads.
  for (const body of [req.body, (req as { validatedBody?: unknown }).validatedBody]) {
    if (isRecord(body) && isRecord(body.data)) {
      body.data = Object.fromEntries(
        Object.entries(body.data).filter(([k]) => START_KEYS.includes(k)),
      );
    }
  }
  next();
}
