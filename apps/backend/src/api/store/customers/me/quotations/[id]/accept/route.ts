import type { AuthenticatedMedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import type { z } from "@medusajs/framework/zod";
import { builderEnabled } from "../../../../../../../lib/builder";
import {
  acceptQuotation,
  quotationView,
  sessionCustomer,
  type AcceptQuotationBody,
} from "../../../../../../../lib/builder/account";
import { shopperActor } from "../../../../../../../lib/google-customer";

const REFUSED = {
  quotation_expired: "This quotation has expired. Ask for a new quote from your saved package.",
  quotation_accepted: "This quotation has already been accepted.",
  quotation_cancelled: "This quotation was cancelled.",
} as const;

/**
 * POST /store/customers/me/quotations/:id/accept (F-33 "Accept & Order"): adds the quoted package
 * to the customer's own cart at today's prices (not a price hold). Answers:
 * - 200 `{ quotation, cart_id, package_id }`: added; the order is placed through checkout;
 * - 409 `price_changed` with the quoted and today's total and each changed line: send again with
 *   `accept_total` = today's total to confirm;
 * - 409 `quotation_expired` / `quotation_accepted` / `quotation_cancelled`, or `package_not_ready`;
 * - 404 for another customer's quotation or cart, and while the builder is off.
 */
export async function POST(
  req: AuthenticatedMedusaRequest<z.infer<typeof AcceptQuotationBody>>,
  res: MedusaResponse,
) {
  if (!(await builderEnabled(req.scope))) {
    res.status(404).json({ type: "not_found", message: "The package builder is not available." });
    return;
  }
  const out = await acceptQuotation(
    req.scope,
    sessionCustomer(req),
    req.params.id!,
    req.validatedBody,
    shopperActor(req),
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
        checks: out.result.checks.filter((c) => c.level === "block"),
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
      });
  }
}
