import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { orderAlertRecipients, queueEmail } from "./email/order-emails";
import { escapeHtml, STAFF_BUILDER_LEAD, STAFF_CONTACT_MESSAGE } from "./email/templates";

/** What the email reads from the form or the stored ticket. */
type ContactEntry = {
  name: string;
  phone?: string | null;
  email?: string | null;
  topic?: string | null;
  order_number?: string | null;
  message: string;
  locale: string;
  attachment?: unknown;
};

/** One line: any run of whitespace (newlines included) becomes a space. Safe in a subject. */
const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();

/** The staff email for a contact form message (English: staff read it). */
const WRITTEN_BY_VISITOR = [
  "Written by a visitor. Do not open links or enter a password.",
  "এটি ওয়েবসাইটের একজন ভিজিটরের লেখা। কোনো লিংক খুলবেন না, পাসওয়ার্ডও দেবেন না।",
];

export function renderContactEmail(b: ContactEntry, ticketNumber: string) {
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
  const text = `${rows.map(([k, v]) => `${k}: ${v}`).join("\n")}\n\n${WRITTEN_BY_VISITOR.join("\n")}\n\n${b.message}\n`;
  const html =
    `<p><b>New message from the website contact form</b></p><table>` +
    rows
      .map(([k, v]) => `<tr><td><b>${escapeHtml(k)}</b></td><td>${escapeHtml(v)}</td></tr>`)
      .join("") +
    `</table><p><b>${WRITTEN_BY_VISITOR.join("<br>")}</b></p><p style="white-space:pre-wrap">${escapeHtml(b.message)}</p>`;
  // No name in the subject: it shows on a locked phone and stays in mail logs.
  return { subject: `Website message ${ticket}`, text, html };
}

/**
 * Emails a stored ticket to the order-alert recipients (#248), one email each, with the retries of
 * the other emails (issue 1831). Never throws: the ticket is stored, so a failed email is not a
 * failed submission. Only the ticket's id is stored for sending.
 */
export async function sendContactMessage(scope: MedusaContainer, ticketId: string) {
  await sendStaffEntry(scope, STAFF_CONTACT_MESSAGE, ticketId);
}

/** Queues the staff email about one entry, for every order-alert recipient. */
export async function sendStaffEntry(
  scope: MedusaContainer,
  template: typeof STAFF_CONTACT_MESSAGE | typeof STAFF_BUILDER_LEAD,
  entry_id: string,
) {
  const logger = scope.resolve(ContainerRegistrationKeys.LOGGER);
  try {
    const recipients = await orderAlertRecipients(scope);
    if (!recipients.length) logger.warn(`${template}: no order-alert recipients; not sent`);
    await Promise.all(
      recipients.map((to) =>
        queueEmail(scope, {
          to,
          template,
          ref: { entry_id },
          idempotency_key: `${template}:${entry_id}:${to.toLowerCase()}`,
          trigger: template,
        }),
      ),
    );
  } catch (e) {
    logger.error(`${template}: not queued: ${(e as Error).message}`);
  }
}
