import { model } from "@medusajs/framework/utils";

export const QUOTATION_STATUSES = ["quoted", "accepted", "cancelled"] as const;
export type QuotationStatus = (typeof QUOTATION_STATUSES)[number];

/**
 * A stored quotation (issues 607, 227; Figma F-33, P-10). Not a price promise (owner, 15 Dec and
 * 21 Dec 2026): `expires_at` (7 days) is only the window in which Accept works, and Accept prices
 * the package again. "Expired" is never stored: it is `quoted` past `expires_at`. The PDF is kept
 * in the private bucket (`pdf_file_id`), never on a public URL, and the id never leaves the API.
 * `source = staff` and `request_id` are for staff quotes (second PR). `share_code` is the shared
 * package link (`shared_package.code`, issue 600) the PDF's QR code opens, or null when it opens
 * the builder: the cleanup job (issue 1589) never deletes a link a quotation points at.
 */
export const Quotation = model
  .define("quotation", {
    id: model.id({ prefix: "quo" }).primaryKey(),
    number: model.text(), // Q-YYYY-NNNNN, shown to the customer; not a lookup key
    customer_id: model.text(),
    title: model.text(), // the package's name ("Office 16-camera package")
    source: model.enum(["builder", "staff"]).default("builder"),
    saved_package_id: model.text().nullable(),
    request_id: model.text().nullable(),
    request: model.json().nullable(), // builder answers and picks, priced again on Accept
    lines: model.json(),
    installation: model.json().nullable(),
    subtotal: model.number(),
    total: model.number(),
    currency_code: model.text().default("bdt"),
    locale: model.enum(["en", "bn"]).default("en"),
    status: model.enum([...QUOTATION_STATUSES]).default("quoted"),
    quoted_at: model.dateTime(),
    expires_at: model.dateTime(),
    accepted_at: model.dateTime().nullable(),
    cart_id: model.text().nullable(),
    pdf_file_id: model.text().nullable(),
    share_code: model.text().nullable(),
    created_by: model.text().nullable(),
  })
  .indexes([
    { on: ["number"], unique: true, where: "deleted_at IS NULL" },
    { on: ["customer_id"] },
    { on: ["saved_package_id"] },
    { on: ["share_code"] },
  ]);
