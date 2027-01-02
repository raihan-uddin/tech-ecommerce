import type { MedusaNextFunction, MedusaRequest, MedusaResponse } from "@medusajs/framework/http";

const NAME = { max: 200, what: "A name" };
const LINE = { max: 300, what: "An address line" };
/** Longer than anybody's; the storefront's forms stop at 200. Medusa itself takes any length. */
const LIMITS: Record<string, { max: number; what: string }> = {
  first_name: NAME,
  last_name: NAME,
  company: NAME,
  company_name: NAME,
  address_name: NAME,
  address_1: LINE,
  address_2: LINE,
  city: LINE,
  province: LINE,
  postal_code: LINE,
  phone: { max: 40, what: "A phone number" },
};

/** Names and addresses a shopper sends, for a cart (two addresses) or an account: 400 when too long. */
export function limitAddressTexts(
  req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
) {
  const body = (req.body ?? {}) as Record<string, unknown>;
  for (const from of [body, body.shipping_address, body.billing_address]) {
    for (const [field, value] of Object.entries(from && typeof from === "object" ? from : {})) {
      const limit = Object.hasOwn(LIMITS, field) ? LIMITS[field]! : null;
      if (!limit || typeof value !== "string" || value.length <= limit.max) continue;
      res.status(400).json({
        type: "invalid_data",
        message: `${limit.what} can have at most ${limit.max} characters (${field}).`,
      });
      return;
    }
  }
  next();
}
