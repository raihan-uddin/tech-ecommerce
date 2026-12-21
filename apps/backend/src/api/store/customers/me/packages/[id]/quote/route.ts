import type { AuthenticatedMedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import type { z } from "@medusajs/framework/zod";
import { shopperActor } from "../../../../../../../lib/google-customer";
import {
  createQuotation,
  ownPackage,
  quotationView,
  RenderBusy,
  sessionCustomer,
  type QuotePackageBody,
} from "../../../../../../../lib/builder/account";
import { PackageNotReady } from "../../../../../../../lib/builder/cart-package";

/**
 * POST /store/customers/me/packages/:id/quote (#607): the saved package priced now and kept as a
 * quotation (number, 7 days to accept, PDF in the private bucket). 409 with the engine's checks
 * when the package cannot be ordered as it is; 503 when the PDF renderer is busy.
 */
export async function POST(
  req: AuthenticatedMedusaRequest<z.infer<typeof QuotePackageBody>>,
  res: MedusaResponse,
) {
  const pkg = await ownPackage(req.scope, sessionCustomer(req), req.params.id!);
  try {
    const row = await createQuotation(req.scope, pkg, req.validatedBody.locale, shopperActor(req));
    res.status(201).json({ quotation: quotationView(row) });
  } catch (err) {
    if (err instanceof PackageNotReady) {
      res.status(409).json({
        type: "not_allowed",
        code: "package_not_ready",
        message: `The package is ${err.result.status}.`,
        status: err.result.status,
        checks: err.result.checks.filter((c) => c.level === "block"),
      });
      return;
    }
    if (err instanceof RenderBusy) {
      res.setHeader("Retry-After", "5");
      res.status(503).json({ type: "unexpected_state", message: "Busy: try again in a moment." });
      return;
    }
    throw err;
  }
}
