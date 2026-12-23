/**
 * Human ticket numbers for the contact form (#851). `C-2026-00123`: the year in Asia/Dhaka
 * (so a message sent just before midnight in Bangladesh keeps that day's year) and a sequence
 * value padded to 5 digits. Latin digits only. The number is shown to the visitor; it is not
 * a lookup key. There is no public route that reads a ticket by this number.
 */

const DHAKA = "Asia/Dhaka";

/** `C-YYYY-NNNNN` for sequence value `seq` at `at` (default now). */
export function formatTicketNumber(seq: number, at: Date = new Date()): string {
  const year = new Intl.DateTimeFormat("en-US", {
    timeZone: DHAKA,
    year: "numeric",
  }).format(at);
  const n = String(Math.trunc(Math.abs(seq))).padStart(5, "0");
  return `C-${year}-${n}`;
}

/** `R-YYYY-NNNNN`: a builder lead's request number (issue 610), the ticket format with an R. */
export const formatLeadNumber = (seq: number, at: Date = new Date()) =>
  formatTicketNumber(seq, at).replace(/^C-/, "R-");
