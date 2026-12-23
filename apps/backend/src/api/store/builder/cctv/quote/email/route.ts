import type { AuthenticatedMedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { engine, engineInput, logUncosted } from "../../../../../../lib/builder";
import { sessionCustomer } from "../../../../../../lib/builder/account";
import type { QuoteBody } from "../../../../../../lib/builder/quote";
import { maskEmail, quoteEmail } from "../../../../../../lib/builder/quote-email";
import { quotePdf } from "../../../../../../lib/builder/quote-pdf";
import { sendBrevoEmail, type BrevoConfig } from "../../../../../../lib/email/brevo";
import { storeInfo } from "../../../../../../lib/email/order-emails";
import { INTEGRATIONS_MODULE } from "../../../../../../modules/integrations";
import type IntegrationsModuleService from "../../../../../../modules/integrations/service";

/**
 * POST /store/builder/cctv/quote/email (issue 603, owner 23 Dec): the same request as the PDF
 * route, priced again by the engine, and the PDF quotation emailed to the signed-in customer's
 * own account email (the route takes no address). 200 `{ sent_to }` with the address masked.
 * 409 `package_not_ready` when the package cannot be ordered; 409 `no_email` when the account has
 * no email; 503 when the PDF renderer is busy or the email connector is not set up; 502 when
 * Brevo refuses. Nothing is stored and no address is logged.
 */
export async function POST(req: AuthenticatedMedusaRequest<QuoteBody>, res: MedusaResponse) {
  const body = req.validatedBody;
  const logger = req.scope.resolve(ContainerRegistrationKeys.LOGGER);
  const customer = await req.scope
    .resolve(Modules.CUSTOMER)
    .retrieveCustomer(sessionCustomer(req), { select: ["email"] });
  if (!customer.email) {
    res.status(409).json({
      type: "not_allowed",
      code: "no_email",
      message: "Add an email address to your account first.",
    });
    return;
  }
  const email = await req.scope
    .resolve<IntegrationsModuleService>(INTEGRATIONS_MODULE)
    .getConfig("email");
  if (!email) {
    logger.warn("builder quote email: the email connector is not configured; nothing sent");
    res
      .status(503)
      .json({
        type: "unexpected_state",
        code: "email_unavailable",
        message: "Email is not available.",
      });
    return;
  }

  const { catalogue, ctx } = await engineInput(req.scope);
  const result = engine.evaluate(body.request, catalogue, ctx);
  logUncosted(logger, result, catalogue);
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
  try {
    await sendBrevoEmail(
      email.values as unknown as BrevoConfig,
      quoteEmail(customer.email, data, pdf, body.locale, await storeInfo(req.scope, body.locale)),
    );
  } catch (e) {
    // Brevo's error carries no address or key (brevo.ts).
    logger.error(`builder quote email failed: ${(e as Error).message}`);
    res.status(502).json({ type: "unexpected_state", message: "The email could not be sent." });
    return;
  }
  res.json({ sent_to: maskEmail(customer.email) });
}
