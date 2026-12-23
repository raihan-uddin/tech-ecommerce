import { model } from "@medusajs/framework/utils";

export const EMAIL_CONFIRM_SOURCES = ["google", "email_change", "link", "order"] as const;
export type EmailConfirmSource = (typeof EMAIL_CONFIRM_SOURCES)[number];

/**
 * Whether a customer's email address is confirmed (issue 1588), one row per customer. `email` is
 * the address that was confirmed (lower case): the customer's email is confirmed only while it
 * is still that address, so any change of the email (by the customer, staff or an import) resets
 * the flag without another write. `source` says how: a Google sign-in with that verified address,
 * the email-change link (issue 789), the confirm-your-email link, or `order` for customers who
 * had ordered with the address before this existed (the one-time migration).
 *
 * The same row holds the pending confirm-your-email link: only the SHA-256 of its token
 * (`token_hash`), the address it was sent to and when it expires. A new link replaces it; using
 * it clears it. Deleted by the personal-data erase and listed in docs/privacy-data-map.md.
 */
export const CustomerEmailConfirmation = model
  .define("customer_email_confirmation", {
    id: model.id({ prefix: "emconf" }).primaryKey(),
    customer_id: model.text(),
    email: model.text().nullable(),
    confirmed_at: model.dateTime().nullable(),
    source: model.enum([...EMAIL_CONFIRM_SOURCES]).nullable(),
    token_hash: model.text().nullable(),
    token_email: model.text().nullable(),
    token_expires_at: model.dateTime().nullable(),
  })
  .indexes([
    { on: ["customer_id"], unique: true },
    { on: ["token_hash"], unique: true },
  ]);
