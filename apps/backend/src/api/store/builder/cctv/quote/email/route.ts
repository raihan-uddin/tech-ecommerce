import type { AuthenticatedMedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { createHash } from "node:crypto";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { engine, engineInput, logUncosted } from "../../../../../../lib/builder";
import { sessionCustomer } from "../../../../../../lib/builder/account";
import type { QuoteBody } from "../../../../../../lib/builder/quote";
import { maskEmail, quoteEmail } from "../../../../../../lib/builder/quote-email";
import { quotePdf } from "../../../../../../lib/builder/quote-pdf";
import { sendBrevoEmail, type BrevoConfig } from "../../../../../../lib/email/brevo";
import { emailConfirmed } from "../../../../../../lib/email-confirmation";
import { storeInfo } from "../../../../../../lib/email/order-emails";
import { digest, hit, unhit } from "../../../../../../lib/rate-limit";
import { INTEGRATIONS_MODULE } from "../../../../../../modules/integrations";
import type IntegrationsModuleService from "../../../../../../modules/integrations/service";

/** The same package and language again within this time is not emailed twice. */
const DUP_WINDOW_SEC = 600;
/** Quote emails one address gets a day, whichever account asks (the email is not verified). */
export const MAX_PER_ADDRESS = 10;
/** A PDF bigger than this is not emailed. */
const MAX_PDF_BYTES = 5 * 1024 * 1024;

/**
 * POST /store/builder/cctv/quote/email (issue 603, owner 23 Dec): the same request as the PDF
 * route, priced again by the engine, and the PDF quotation emailed to the signed-in customer's
 * own account email (the route takes no address). 200 `{ sent_to }` with the address masked.
 * 409 `package_not_ready` when the package cannot be ordered; 409 `no_email` when the account has
 * no email; 409 `email_not_confirmed` while that email is not confirmed (issue 1588); 429
 * `recipient_limit` after `MAX_PER_ADDRESS` emails to that address in a day; 503 when the PDF
 * renderer is busy or the email connector is not set up; 502 when Brevo refuses.
 * Nothing is stored and no address is logged.
 *
 * Security review (PR 1575): the same request from the same customer within 10 minutes answers
 * 200 without a second email (a storefront retry after a timeout). When nothing was sent, the
 * duplicate key and the address's daily count are given back.
 */
export async function POST(req: AuthenticatedMedusaRequest<QuoteBody>, res: MedusaResponse) {
  const body = req.validatedBody;
  const logger = req.scope.resolve(ContainerRegistrationKeys.LOGGER);
  const customerId = sessionCustomer(req);
  const customer = await req.scope
    .resolve(Modules.CUSTOMER)
    .retrieveCustomer(customerId, { select: ["email"] });
  if (!customer.email) {
    res.status(409).json({
      type: "not_allowed",
      code: "no_email",
      message: "Add an email address to your account first.",
    });
    return;
  }
  // An address typed at registration is not checked: nothing goes to it until it is confirmed
  // (issue 1588). The storefront shows the confirm prompt.
  if (!(await emailConfirmed(req.scope, customerId))) {
    res.status(409).json({
      type: "not_allowed",
      code: "email_not_confirmed",
      message: "Confirm your email address first.",
    });
    return;
  }
  const email = await req.scope
    .resolve<IntegrationsModuleService>(INTEGRATIONS_MODULE)
    .getConfig("email");
  if (!email) {
    logger.warn("builder quote email: the email connector is not configured; nothing sent");
    res.status(503).json({
      type: "unexpected_state",
      code: "email_unavailable",
      message: "Email is not available.",
    });
    return;
  }

  const to = customer.email;
  const sentTo = maskEmail(to);
  const asked = createHash("sha256")
    .update(JSON.stringify([body.request, body.locale]))
    .digest("hex");
  const dupKey = `rl:quote-email:dup:${digest(`${customerId}:${asked}`)}`;
  if ((await hit(dupKey, DUP_WINDOW_SEC)) > 1) {
    res.json({ sent_to: sentTo });
    return;
  }
  const toKey = `rl:builder-quote-email:to:${digest(to.toLowerCase())}`;
  if ((await hit(toKey, 86_400)) > MAX_PER_ADDRESS) {
    await unhit(dupKey);
    res.setHeader("Retry-After", "86400");
    res.status(429).json({
      type: "too_many_requests",
      code: "recipient_limit",
      message: "Too many requests. Try later.",
    });
    return;
  }

  let sent = false;
  try {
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
    if (!pdf || pdf.length > MAX_PDF_BYTES) {
      if (pdf) logger.error(`builder quote email: the PDF is ${pdf.length} bytes; not sent`);
      res.setHeader("Retry-After", "5");
      res.status(503).json({ type: "unexpected_state", message: "Busy: try again in a moment." });
      return;
    }
    try {
      await sendBrevoEmail(
        email.values as unknown as BrevoConfig,
        quoteEmail(to, data, pdf, body.locale, await storeInfo(req.scope, body.locale)),
      );
    } catch (e) {
      // Brevo's error carries no address or key (brevo.ts).
      logger.error(`builder quote email failed: ${(e as Error).message}`);
      res.status(502).json({ type: "unexpected_state", message: "The email could not be sent." });
      return;
    }
    sent = true;
    res.json({ sent_to: sentTo });
  } finally {
    // Nothing went out: a retry may send, and the address's daily count is given back.
    if (!sent) await Promise.all([unhit(dupKey), unhit(toKey)]);
  }
}
