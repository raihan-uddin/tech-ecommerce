import type { MedusaNextFunction, MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { cutText, isGatewayProvider, type FailedReason } from "./gateways";

const isRecord = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === "object" && !Array.isArray(v);

/**
 * A payment session's `data` in a store answer: the gateway's page while an online payment is
 * pending, and that the gateway was asked and did not say (the return page then tells the shopper
 * not to pay again, issue 2270). Of a failed one: whether the shopper cancelled it, or that money
 * came which the shop has to check, so that nobody pays again (issue 2267).
 * Nothing in any other state, for any other provider or key.
 */
export function publicSessionData(session: Record<string, unknown>): {
  redirect_url?: string;
  no_answer?: true;
  failed_reason?: FailedReason;
  needs_check?: true;
} {
  const { data, provider_id, status } = session;
  if (!isGatewayProvider(provider_id) || !isRecord(data)) return {};
  if (status === "error") {
    if (data.mismatch === true) return { needs_check: true };
    const why = data.failed_reason;
    return why === "cancelled" || why === "failed" ? { failed_reason: why } : {};
  }
  if (status !== "pending") return {};
  return {
    ...(typeof data.redirect_url === "string" && { redirect_url: data.redirect_url }),
    ...(data.no_answer === true && { no_answer: true as const }),
  };
}

/** What the checkout sends about the shopper, and its longest text (MAX_TEXT in the storefront). */
const SHOPPER_KEYS = ["name", "email", "phone", "address", "city"];
const SHOPPER_TEXT_MAX = 200;
/** Left out when it cannot be kept whole: a changed one is somebody else's (see `whole`). */
const CONTACT_KEYS = ["email", "phone"];

/** The `data` a payment may start with: text for an online gateway's own page, else nothing. */
export function allowedStartData(provider: unknown, data: unknown): Record<string, unknown> {
  if (!isGatewayProvider(provider) || !isRecord(data)) return {};
  const { locale, shopper } = data;
  return {
    ...((locale === "en" || locale === "bn") && { locale }),
    ...(isRecord(shopper) && {
      shopper: Object.fromEntries(
        SHOPPER_KEYS.flatMap((k) => {
          const own = shopper[k];
          if (typeof own !== "string") return [];
          const kept = cutText(own, SHOPPER_TEXT_MAX);
          return CONTACT_KEYS.includes(k) && kept !== own ? [] : [[k, kept]];
        }),
      ),
    }),
  };
}

/** Store middleware on POST …/payment-sessions: `data` reduced to allowedStartData. */
export function sessionStartData(
  req: MedusaRequest,
  _res: MedusaResponse,
  next: MedusaNextFunction,
) {
  // Before or after Medusa's own body validation: clean whichever body the handler reads.
  for (const body of [req.body, (req as { validatedBody?: unknown }).validatedBody]) {
    if (isRecord(body) && isRecord(body.data)) {
      body.data = allowedStartData(body.provider_id, body.data);
    }
  }
  next();
}
