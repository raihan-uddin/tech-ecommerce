import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { sendContactMessage } from "../../../lib/contact-message";
import type { ContactMessageBody } from "./validators";

/**
 * POST /store/contact: the Contact page form (#248). No account. Emails the order-alert
 * recipients through the email connector; answers 503 when no connector or recipient is configured. A filled
 * honeypot (`website`) gets the same 201 and sends nothing. 503 too when Brevo refuses, so the page
 * can say "call us". Nothing is stored; the log lines hold no personal data.
 */
export async function POST(req: MedusaRequest<ContactMessageBody>, res: MedusaResponse) {
  const body = req.validatedBody;
  if (!body.website) {
    try {
      if (!(await sendContactMessage(req.scope, body))) {
        // No email connector or no recipient: refuse, so the page can say to phone instead.
        res.status(503).json({ type: "unavailable", message: "Messages cannot be taken online." });
        return;
      }
    } catch (e) {
      req.scope
        .resolve(ContainerRegistrationKeys.LOGGER)
        .error(`contact form: send failed: ${(e as Error).message}`);
      res.status(503).json({ type: "unavailable", message: "Could not send the message." });
      return;
    }
  }
  res.status(201).json({ ok: true });
}
