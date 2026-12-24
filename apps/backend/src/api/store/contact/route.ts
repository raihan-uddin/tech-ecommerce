import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { checkContactAttachment, storeContactAttachment } from "../../../lib/contact-attachment";
import { sendContactMessage } from "../../../lib/contact-message";
import { saveContactTicket } from "../../../lib/contact-ticket";
import { dropPrivateFile } from "../../../lib/private-files";
import type { ContactMessageBody } from "./validators";

/**
 * POST /store/contact (#248, #851). No account. Stores a ticket first (except a filled honeypot,
 * which gets 201 and stores nothing), then emails the order-alert recipients. The visitor gets
 * the ticket number even when the email cannot be sent, because staff can read the ticket.
 * 503 only when the ticket or its file cannot be stored. No personal data in the log, and no
 * public lookup by ticket number. The answer is `{ok: true, ticket_number}` only.
 */
export async function POST(req: MedusaRequest<ContactMessageBody>, res: MedusaResponse) {
  const body = req.validatedBody;
  if (body.website) {
    res.status(201).json({ ok: true });
    return;
  }

  const logger = req.scope.resolve(ContainerRegistrationKeys.LOGGER);
  let attachment: { key: string; name: string; mime: string } | undefined;
  if (body.attachment) {
    const checked = checkContactAttachment(body.attachment);
    if (!checked.ok) {
      res.status(400).json({ type: "invalid_data", code: checked.code, message: checked.message });
      return;
    }
    try {
      const key = await storeContactAttachment(req.scope, checked);
      attachment = { key, name: checked.filename, mime: checked.mime };
    } catch (e) {
      logger.error(`contact form: file store failed: ${(e as Error).name}`);
      res.status(503).json({ type: "unavailable", message: "Messages cannot be taken online." });
      return;
    }
  }

  let ticketNumber: string;
  try {
    ticketNumber = (await saveContactTicket(req.scope, body, attachment)).ticket_number;
  } catch (e) {
    if (attachment) await dropPrivateFile(req.scope, attachment.key);
    logger.error(`contact form: ticket store failed: ${(e as Error).name}`);
    res.status(503).json({ type: "unavailable", message: "Messages cannot be taken online." });
    return;
  }

  try {
    await sendContactMessage(req.scope, body, ticketNumber);
  } catch (e) {
    logger.error(`contact form: send failed: ${(e as Error).message}`);
  }
  res.status(201).json({ ok: true, ticket_number: ticketNumber });
}
