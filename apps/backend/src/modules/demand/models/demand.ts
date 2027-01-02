import { model } from "@medusajs/framework/utils";

// data-model.md §2.6: notify me (stock alerts) and request this product. Both hold customer
// contact details (PII): only admin routes with `demand.view` return them, never a store route.

export const ALERT_STATUSES = ["active", "sending", "notified", "failed", "cancelled"] as const;
export type AlertStatus = (typeof ALERT_STATUSES)[number];
export const REQUEST_STATUSES = ["open", "called", "fulfilled", "closed"] as const;
export type RequestStatus = (typeof REQUEST_STATUSES)[number];
export const TICKET_TOPICS = ["order", "product", "warranty", "other"] as const;
export type TicketTopic = (typeof TICKET_TOPICS)[number];
export const TICKET_STATUSES = ["open", "in_progress", "closed"] as const;
export type TicketStatus = (typeof TICKET_STATUSES)[number];
export const LOCALES = ["en", "bn"] as const;

/**
 * One "notify me" sign-up. `active` → `sending` when the variant is back in stock (the
 * back-in-stock subscriber emits `demand.stock_alert.back_in_stock`) → `notified` once the
 * email provider has sent it, or `failed` when the last retry failed (#496). One active alert
 * per variant and email for guests, and per variant and account for customers (issue 1095).
 */
export const StockAlert = model
  .define("stock_alert", {
    id: model.id({ prefix: "salert" }).primaryKey(),
    variant_id: model.text(),
    product_id: model.text(),
    customer_id: model.text().nullable(), // guests allowed
    email: model.text(), // lower case
    phone: model.text().nullable(), // 01XXXXXXXXX
    locale: model.enum([...LOCALES]).default("en"),
    status: model.enum([...ALERT_STATUSES]).default("active"),
    notified_at: model.dateTime().nullable(),
    // Times staff re-armed it after `notified` or `failed` (issue 857). Part of the email's
    // idempotency key, so a re-armed alert gets a fresh email instead of the one already sent.
    rearm_count: model.number().default(0),
  })
  .indexes([
    // A guest waits once per product and email (issue 1095). A signed-in customer waits once per
    // product and account, even when a guest row with the same email exists: guest rows are never
    // attached to an account by email (account emails are not verified).
    {
      on: ["variant_id", "email"],
      unique: true,
      where: "status = 'active' AND customer_id IS NULL",
    },
    {
      on: ["variant_id", "customer_id"],
      unique: true,
      where: "status = 'active' AND customer_id IS NOT NULL",
    },
    { on: ["variant_id", "status"] },
  ]);

/**
 * One "tell me when the price drops" sign-up (issue 905). Same life as a stock alert: `active`
 * → `sending` when the variant's shown price is at or below `target_amount` (whole taka) →
 * `notified` or `failed`. A customer has one active alert per variant, and asking again replaces
 * its target. A guest sign-up never changes a waiting alert (anyone can type an email: security
 * review L5): another price is another alert, so the unique key for guests includes the price.
 */
export const PriceAlert = model
  .define("price_alert", {
    id: model.id({ prefix: "palert" }).primaryKey(),
    variant_id: model.text(),
    product_id: model.text(),
    customer_id: model.text().nullable(), // guests allowed
    email: model.text(), // lower case
    target_amount: model.number(),
    locale: model.enum([...LOCALES]).default("en"),
    status: model.enum([...ALERT_STATUSES]).default("active"),
    notified_at: model.dateTime().nullable(),
  })
  .indexes([
    {
      on: ["variant_id", "email", "target_amount"],
      unique: true,
      where: "status = 'active' AND customer_id IS NULL",
    },
    {
      on: ["variant_id", "customer_id"],
      unique: true,
      where: "status = 'active' AND customer_id IS NOT NULL",
    },
    { on: ["variant_id", "status"] },
  ]);

/** "Request this product": a call-back for a product we do not stock or that is out of stock. */
export const ProductRequest = model
  .define("product_request", {
    id: model.id({ prefix: "preq" }).primaryKey(),
    variant_id: model.text().nullable(),
    product_id: model.text().nullable(),
    product_text: model.text().nullable(), // free text when the product is not in the catalogue
    quantity: model.number().default(1),
    customer_id: model.text().nullable(),
    name: model.text(),
    phone: model.text(), // 01XXXXXXXXX
    email: model.text().nullable(),
    note: model.text().nullable(), // from the customer
    locale: model.enum([...LOCALES]).default("en"),
    status: model.enum([...REQUEST_STATUSES]).default("open"),
    staff_note: model.text().nullable(), // call-back notes from staff
  })
  .indexes([{ on: ["status"] }]);

/**
 * One contact-form message (#851). Same inbox as the other demand rows: only admin routes
 * with `demand.view` return it, and name, phone, email, message and the attachment are hidden
 * without `customers.view`. The ticket number is what the visitor sees. There is no store route
 * that looks a ticket up. Kept until an erase matched by email or phone; no automatic prune.
 * The file itself lives in the private bucket (`attachment_key`), never on a public URL.
 */
export const ContactTicket = model
  .define("contact_ticket", {
    id: model.id({ prefix: "ctkt" }).primaryKey(),
    ticket_number: model.text(), // C-YYYY-NNNNN, unique among live rows
    name: model.text(),
    phone: model.text().nullable(), // 01XXXXXXXXX
    email: model.text().nullable(),
    topic: model.enum([...TICKET_TOPICS]).nullable(),
    order_number: model.text().nullable(),
    message: model.text(),
    locale: model.enum([...LOCALES]).default("en"),
    status: model.enum([...TICKET_STATUSES]).default("open"),
    staff_note: model.text().nullable(),
    attachment_key: model.text().nullable(), // private file id, never returned publicly
    attachment_name: model.text().nullable(),
    attachment_mime: model.text().nullable(),
  })
  .indexes([
    // Named as the migration made it: the generated name would be a second, equal index.
    {
      name: "IDX_contact_ticket_number",
      on: ["ticket_number"],
      unique: true,
      where: "deleted_at IS NULL",
    },
    { on: ["status"] },
  ]);

export const LEAD_KINDS = ["site_survey", "engineer"] as const;
export type LeadKind = (typeof LEAD_KINDS)[number];

/**
 * One Package Builder call-back (issue 610, spec §7.2): "Book site survey" or "Talk to an
 * engineer". Same inbox as the other demand rows: only admin routes with `demand.view` return it,
 * and name, phone, area and the note are hidden without `customers.view`. The request number
 * (`R-YYYY-NNNNN`) is what the visitor sees; no store route looks a lead up. `package` is the
 * package as the server priced it when the request was sent (answers, picks, lines, totals; never
 * a cost), or null when it came from the hub without a package. A guest form with no customer id:
 * a personal-data request matches it by phone.
 */
export const BuilderLead = model
  .define("builder_lead", {
    id: model.id({ prefix: "blead" }).primaryKey(),
    lead_number: model.text(), // R-YYYY-NNNNN, unique among live rows
    kind: model.enum([...LEAD_KINDS]),
    name: model.text(),
    phone: model.text(), // 01XXXXXXXXX
    area: model.text(),
    preferred_date: model.text().nullable(), // YYYY-MM-DD, the customer's wish
    note: model.text().nullable(),
    package: model.json().nullable(),
    locale: model.enum([...LOCALES]).default("en"),
    status: model.enum([...TICKET_STATUSES]).default("open"),
    staff_note: model.text().nullable(),
  })
  .indexes([
    // Named as the migration made it, like IDX_contact_ticket_number.
    {
      name: "IDX_builder_lead_number",
      on: ["lead_number"],
      unique: true,
      where: "deleted_at IS NULL",
    },
    { on: ["status"] },
  ]);

/**
 * A customer's open request to delete their account (issue 223). Only open requests are here:
 * withdrawing, closing and the erase delete the row, and the activity log keeps the history
 * (lib/account-deletion-request.ts). No name, phone, email or free text.
 */
export const AccountDeletionRequest = model
  .define("account_deletion_request", {
    id: model.id({ prefix: "acdel" }).primaryKey(),
    customer_id: model.text(),
    locale: model.enum([...LOCALES]).default("en"), // of the emails about it
  })
  .indexes([{ on: ["customer_id"], unique: true, where: "deleted_at IS NULL" }]);

/**
 * Private files the shop still has to delete (issue 1927): the attachments of contact tickets and
 * the PDFs of quotations, also those of the builder-account module. A row is written together with
 * the change that takes the file off its record and is really deleted once the file is gone
 * (lib/private-files.ts). The file of the order list's Export button is listed when it is made and
 * deleted at `delete_after` (issue 2524). `updated_at` is the last try, `created_at` since when the file waits.
 *
 * One file, one record: whatever copies a ticket or quotation has to store its own file, because
 * a file on this list is deleted without asking who else uses it.
 */
export const PrivateFileDeletion = model
  .define("private_file_deletion", {
    id: model.id({ prefix: "pfdel" }).primaryKey(),
    file_key: model.text(), // the storage's id of the file, never returned by an API
    delete_after: model.dateTime().nullable(), // staff may download it until then; null = delete now
  })
  .indexes([{ on: ["file_key"], unique: true, where: "deleted_at IS NULL" }]);
