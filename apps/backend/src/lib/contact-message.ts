import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { sendBrevoEmail, type BrevoConfig } from "./email/brevo";
import { orderAlertRecipients } from "./email/order-emails";
import { escapeHtml } from "./email/templates";
import { INTEGRATIONS_MODULE } from "../modules/integrations";
import type IntegrationsModuleService from "../modules/integrations/service";
import type { ContactMessageBody } from "../api/store/contact/validators";

/** One line: any run of whitespace (newlines included) becomes a space. Safe in a subject. */
const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();

/** The staff email for a contact form message (English: staff read it). */
export function renderContactEmail(b: ContactMessageBody, ticketNumber: string) {
  const ticket = oneLine(ticketNumber);
  const rows: [string, string][] = [
    ["Ticket", ticket],
    ["Name", b.name],
  ];
  if (b.phone) rows.push(["Mobile", b.phone]);
  if (b.email) rows.push(["Email", b.email]);
  if (b.topic) rows.push(["Topic", b.topic]);
  if (b.order_number) rows.push(["Order number", b.order_number]);
  if (b.attachment) rows.push(["Attachment", "yes"]);
  rows.push(["Language", b.locale === "bn" ? "Bangla" : "English"]);
  const text = `${rows.map(([k, v]) => `${k}: ${v}`).join("\n")}\n\n${b.message}\n`;
  const html =
    `<p><b>New message from the website contact form</b></p><table>` +
    rows
      .map(([k, v]) => `<tr><td><b>${escapeHtml(k)}</b></td><td>${escapeHtml(v)}</td></tr>`)
      .join("") +
    `</table><p style="white-space:pre-wrap">${escapeHtml(b.message)}</p>`;
  return {
    subject: `Website message ${ticket} from ${oneLine(b.name).slice(0, 80)}`,
    text,
    html,
  };
}

/**
 * Emails a contact form message to the order-alert recipients through the `email` connector (#248).
 * Does nothing (returns false) when the connector or the recipients are not set up yet. Throws
 * when Brevo refuses. The caller has already stored the ticket, so a failed email is not a
 * failed submission. No name, phone or message is logged.
 */
export async function sendContactMessage(
  scope: MedusaContainer,
  body: ContactMessageBody,
  ticketNumber: string,
): Promise<boolean> {
  const logger = scope.resolve(ContainerRegistrationKeys.LOGGER);
  const [config, recipients] = await Promise.all([
    scope.resolve<IntegrationsModuleService>(INTEGRATIONS_MODULE).getConfig("email"),
    orderAlertRecipients(scope),
  ]);
  if (!config || !recipients.length) {
    logger.warn("contact form: no email connector or order-alert recipients; message not sent");
    return false;
  }
  await sendBrevoEmail(config.values as unknown as BrevoConfig, {
    to: recipients.map((email) => ({ email })),
    ...renderContactEmail(body, ticketNumber),
    tags: ["contact-form"],
  });
  return true;
}
