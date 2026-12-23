import { model } from "@medusajs/framework/utils";

/**
 * A pending customer email change (issue 789): the link sent to the new address carries a random
 * token; only its SHA-256 hash is kept here. Single use (`consumed_at`), 30 minutes
 * (`expires_at`); a new request replaces the customer's pending ones. Deleted by the personal-data
 * erase (lib/personal-data.ts) and listed in docs/privacy-data-map.md.
 */
export const EmailChangeToken = model
  .define("email_change_token", {
    id: model.id({ prefix: "emchg" }).primaryKey(),
    customer_id: model.text(),
    token_hash: model.text(),
    old_email: model.text().nullable(),
    new_email: model.text(),
    locale: model.enum(["en", "bn"]).default("en"),
    expires_at: model.dateTime(),
    consumed_at: model.dateTime().nullable(),
  })
  .indexes([{ on: ["token_hash"], unique: true }, { on: ["customer_id"] }]);
