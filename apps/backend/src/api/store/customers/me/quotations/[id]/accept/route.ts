import type { AuthenticatedMedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import type { z } from "@medusajs/framework/zod";
import {
  acceptQuotation,
  customerActor,
  quotationView,
  sessionCustomer,
  type AcceptQuotationBody,
} from "../../../../../../../lib/builder/account";

const REFUSED = {
  quotation_expired: "This quotation has expired. Ask for a new quote from your saved package.",
  quotation_accepted: "This quotation has already been accepted.",
  quotation_cancelled: "This quotation was cancelled.",
  quotation_outdated:
    "The package of this quotation was changed or deleted, so the quotation cannot be accepted any more. Build the package in the Package Builder and ask for a new quotation.",
} as const;

/**
 * POST /store/customers/me/quotations/:id/accept (F-33 "Accept & Order"): adds the quoted package
 * or products to the customer's own cart at today's prices (not a price hold). Answers:
 * - 200 `{ quotation, cart_id, package_id }`: added (`package_id` null for a staff quotation);
 *   the order is placed through checkout;
 * - 409 `price_changed` with the quoted and today's total and each changed line: send again with
 *   `accept_total` = today's total to confirm;
 * - 409 `contact_needed` when a lock is asked for that is out of stock: send again with `contact`
 *   (as in POST /store/carts/:id/packages); nothing has changed;
 * - 409 `quotation_outdated`: it has doors, and its package was deleted or no longer answers "no"
 *   to the fire and escape door question;
 * - 409 `quotation_expired` / `quotation_accepted` / `quotation_cancelled`, `package_not_ready`,
 *   `lines_unavailable` (a quoted product is gone or has no price), or `out_of_stock` (too few
 *   for the quotation, together with what the cart already has);
 * - 409 from the cart guard (lib/cart-owner.ts): `cart_payment_open` while an online payment for
 *   the cart is open, `cart_not_yours` for another customer's cart;
 * - 404 for another customer's quotation, a cart that is not the customer's yet or is gone, and
 *   for a builder quotation while the builder is off.
 */
export async function POST(
  req: AuthenticatedMedusaRequest<z.infer<typeof AcceptQuotationBody>>,
  res: MedusaResponse,
) {
  const out = await acceptQuotation(
    req.scope,
    sessionCustomer(req),
    req.params.id!,
    req.validatedBody,
    customerActor(),
  );
  switch (out.kind) {
    case "accepted":
      res.json({
        quotation: quotationView(out.quotation),
        cart_id: out.cart_id,
        package_id: out.package_id,
      });
      return;
    case "refused":
      res.status(409).json({ type: "not_allowed", code: out.code, message: REFUSED[out.code] });
      return;
    case "not_ready":
      res.status(409).json({
        type: "not_allowed",
        code: "package_not_ready",
        message: `The package is ${out.result.status}.`,
        status: out.result.status,
        checks: (out.result.checks as { level: string }[]).filter((c) => c.level === "block"),
      });
      return;
    case "contact_needed":
      res.status(409).json({
        type: "not_allowed",
        code: "contact_needed",
        message: out.error.message,
        text: out.error.text,
        requested: out.error.requested,
      });
      return;
    case "unavailable":
      res.status(409).json({
        type: "not_allowed",
        code: "lines_unavailable",
        message: "Some products in this quotation are not available now. Ask us for a new quote.",
        variant_ids: out.variant_ids,
      });
      return;
    case "out_of_stock":
      res.status(409).json({
        type: "not_allowed",
        code: "out_of_stock",
        message: "There is not enough stock for this quotation now. Nothing was added to the cart.",
      });
      return;
    case "price_changed":
      res.status(409).json({
        type: "not_allowed",
        code: "price_changed",
        message: "Prices or parts have changed since the quote. Confirm today's total to continue.",
        quoted_total: out.quoted_total,
        total: out.total,
        changes: out.changes,
        requested: out.requested,
      });
  }
}
