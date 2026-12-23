import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { engine, engineInput, logUncosted } from "../../../../../lib/builder";
import type { QuoteBody } from "../../../../../lib/builder/quote";
import { quotePdf } from "../../../../../lib/builder/quote-pdf";
import { sendPdf } from "../../../../../lib/invoice/http";

/**
 * POST /store/builder/cctv/quote (#597): the package priced again by the engine (never the
 * browser's prices) and returned as an A4 PDF quotation. A package that is not complete, or that
 * a check blocks, gets no quote (409, with its checks), as it cannot be ordered either. Nothing
 * about the customer is stored: only the package itself, as a shared link for the QR code
 * (issue 600); a signed-in customer's saved quotation is `/store/customers/me/packages/:id/quote`.
 */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const body = req.validatedBody as QuoteBody;
  const { catalogue, ctx } = await engineInput(req.scope);
  const result = engine.evaluate(body.request, catalogue, ctx);
  logUncosted(req.scope.resolve(ContainerRegistrationKeys.LOGGER), result, catalogue);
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
