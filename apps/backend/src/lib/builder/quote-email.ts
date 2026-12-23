import type { EmailMessage } from "../email/brevo";
import { renderQuoteEmail, type QuoteEmailData } from "../email/templates";
import type { QuoteData } from "./quote";

/**
 * "Email me this quote" (issue 603): the builder's PDF quotation, sent to the signed-in
 * customer's own account email. The email repeats the PDF's number, package name and totals
 * (the same `QuoteData`, so the email and its attachment never disagree).
 */
export function quoteEmail(
  to: string,
  data: QuoteData,
  pdf: Buffer,
  locale: "en" | "bn",
  store: QuoteEmailData["store"],
): EmailMessage {
  return {
    to: [{ email: to }],
    ...renderQuoteEmail({
      locale,
      store,
      quote: { number: data.number, label: data.label, totals: data.totals, link: data.link },
    }),
    attachments: [{ name: `${data.number}.pdf`, content: pdf }],
    tags: ["builder-quote"],
  };
}

/** "r…@g…": enough for the customer to recognise their address, never the whole of it. */
export function maskEmail(email: string): string {
  const at = email.lastIndexOf("@");
  const local = at > 0 ? email.slice(0, at) : email;
  const domain = at > 0 ? email.slice(at + 1) : "";
  return `${local.slice(0, 1)}…@${domain.slice(0, 1)}…`;
}
