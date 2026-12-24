import type { MedusaNextFunction, MedusaRequest, MedusaResponse } from "@medusajs/framework/http";

/**
 * An email address as carts and staff orders keep it: small letters, no spaces around it (issue
 * 2050). Medusa counts a coupon's "per email" limit on the text as stored, so another spelling of
 * one address would be another customer.
 */
export const normalEmail = (email: string) => email.trim().toLowerCase();

/** Middleware for a body with an `email`, whether the core validation ran before it or not. */
export function normalEmailBody(
  req: MedusaRequest,
  _res: MedusaResponse,
  next: MedusaNextFunction,
) {
  for (const body of [req.body, (req as { validatedBody?: unknown }).validatedBody]) {
    const at = body as { email?: unknown } | null | undefined;
    if (at && typeof at === "object" && typeof at.email === "string") {
      at.email = normalEmail(at.email);
    }
  }
  next();
}
