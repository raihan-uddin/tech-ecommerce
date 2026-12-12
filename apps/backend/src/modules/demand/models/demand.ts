import { model } from "@medusajs/framework/utils";

// data-model.md §2.6: notify me (stock alerts) and request this product. Both hold customer
// contact details (PII): only admin routes with `demand.view` return them, never a store route.

export const ALERT_STATUSES = ["active", "sending", "notified", "failed", "cancelled"] as const;
export type AlertStatus = (typeof ALERT_STATUSES)[number];
export const REQUEST_STATUSES = ["open", "called", "fulfilled", "closed"] as const;
export type RequestStatus = (typeof REQUEST_STATUSES)[number];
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
