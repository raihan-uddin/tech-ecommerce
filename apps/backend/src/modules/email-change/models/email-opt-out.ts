import { model } from "@medusajs/framework/utils";

/** `reviews`: review requests. `alerts`: price-drop and back-in-stock emails. */
export const EMAIL_TOPICS = ["reviews", "alerts"] as const;
export type EmailTopic = (typeof EMAIL_TOPICS)[number];

/**
 * An address that asked for no more emails of one topic (issues 1738, 1718). Per address, not per
 * customer: guests have no customer row, and the stop link proves the mailbox, not an account.
 * No row = the emails may be sent; turning them on again deletes the row.
 *
 * `email_hash` is the plain SHA-256 of the lower-case address (lib/email-opt-out.ts). It is not
 * keyed with a secret on purpose: a rotated secret would match nothing and silently restart the
 * emails. It can be guessed from a known address, so it is still personal data: no route returns
 * it. Kept when the customer is erased, so the person's wish outlives the account.
 */
export const EmailOptOut = model
  .define("email_opt_out", {
    id: model.id({ prefix: "emout" }).primaryKey(),
    email_hash: model.text(),
    topic: model.enum([...EMAIL_TOPICS]),
  })
  .indexes([{ on: ["email_hash", "topic"], unique: true }]);
