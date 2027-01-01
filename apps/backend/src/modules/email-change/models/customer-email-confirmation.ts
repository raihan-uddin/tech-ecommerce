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
 * it clears it. Two check constraints keep each half whole: the confirmed address, its time and
 * its source are set together or not at all, and so are the link's three columns.
 *
 * `holder_email` (issue 2112) is the address (lower case) that the account's holder confirmed:
 * a link opened while signed in to this account, or a Google sign-in with that address. Orders
 * placed without signing in join the account only while it equals the customer's email, so a
 * new address never inherits it. Deleted by the personal-data erase and listed in docs/privacy-data-map.md.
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
    holder_email: model.text().nullable(),
  })
  .checks([
    {
      name: "customer_email_confirmation_confirmed_check",
      expression: "num_nulls(email, confirmed_at, source) in (0, 3)",
    },
    {
      name: "customer_email_confirmation_token_check",
      expression: "num_nulls(token_hash, token_email, token_expires_at) in (0, 3)",
    },
  ])
  .indexes([
    { on: ["customer_id"], unique: true },
    { on: ["token_hash"], unique: true },
  ]);
