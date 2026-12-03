import type { MedusaResponse } from "@medusajs/framework/http";
import type { Locale } from "../email/templates";

/** `?locale=bn` → বাংলা; anything else English. */
export const invoiceLocale = (v: unknown): Locale => (v === "bn" ? "bn" : "en");

/** Sends the PDF to show in the browser (print or save from there); never cached. */
export function sendPdf(res: MedusaResponse, pdf: Buffer, filename: string) {
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `inline; filename="${filename}"`);
  res.setHeader("Cache-Control", "private, no-store");
  res.send(pdf);
}
