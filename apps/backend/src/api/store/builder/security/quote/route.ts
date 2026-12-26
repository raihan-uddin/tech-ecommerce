import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { quotePdf } from "../../../../../lib/builder/quote-pdf";
import {
  evaluateSecurityPackage,
  type SecurityQuoteBody,
} from "../../../../../lib/builder/security";
import { sendPdf } from "../../../../../lib/invoice/http";

/**
 * POST /store/builder/security/quote (issue 609): the door or attendance package priced again by
 * the server and returned as an A4 PDF quotation, with the rules of the CCTV one (409 with its
 * checks when it cannot be ordered). A lock that is out of stock is a row without a price.
 */
export async function POST(req: MedusaRequest<SecurityQuoteBody>, res: MedusaResponse) {
  const body = req.validatedBody;
  const result = await evaluateSecurityPackage(req.scope, body.request);
  if (result.status !== "ok") {
    res.status(409).json({
      type: "not_allowed",
      code: "package_not_ready",
      message: `The package is ${result.status}.`,
      status: result.status,
      checks: result.checks.filter((c) => c.level === "block"),
    });
    return;
  }
  const { data, pdf } = await quotePdf(req.scope, result, body);
  if (!pdf) {
    res.setHeader("Retry-After", "5");
    res.status(503).json({ type: "unexpected_state", message: "Busy: try again in a moment." });
    return;
  }
  sendPdf(res, pdf, `${data.number}.pdf`);
}
