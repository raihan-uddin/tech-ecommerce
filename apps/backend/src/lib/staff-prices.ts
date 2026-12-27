import type { MedusaNextFunction, MedusaRequest, MedusaResponse } from "@medusajs/framework/http";

type Item = { variant_id?: string | null; is_tax_inclusive?: boolean };

/**
 * An item that staff type into a staff order, such as "Installation", costs what they typed, with
 * the VAT in it, like every price of the shop (issue 2122). Medusa takes "VAT included" from the
 * price list, which has no such item, and would add the VAT on top.
 *
 * Medusa's own body check knows no such field, so it is set on the body that check has passed.
 */
export function staffPricesIncludeVat(
  req: MedusaRequest,
  _res: MedusaResponse,
  next: MedusaNextFunction,
) {
  const { items } = (req.validatedBody ?? {}) as { items?: Item[] };
  for (const item of items ?? []) {
    if (!item.variant_id) item.is_tax_inclusive = true;
  }
  next();
}
