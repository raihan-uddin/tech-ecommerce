import { model } from "@medusajs/framework/utils";

/** `waiting`: asked again at `next_check_at`. Any other state is final. */
export const PAYMENT_CHECK_STATES = [
  "waiting",
  "settled", // its cart has the order, or the money went back in full
  "not_paid",
  "paid_without_order", // staff were told (`payment.refund_needed`)
  "unclear", // staff were told (`payment.unclear`)
] as const;
export type PaymentCheckState = (typeof PAYMENT_CHECK_STATES)[number];

const oneOf = (values: readonly string[]) => values.map((v) => `'${v}'`).join(", ");
export const PAYMENT_CHECK_CHECKS = [
  { name: "payment_check_mode_check", expression: `mode in (${oneOf(["sandbox", "live"])})` },
  {
    name: "payment_check_state_check",
    expression: `state in (${oneOf(PAYMENT_CHECK_STATES)})`,
  },
  {
    name: "payment_check_waiting_check",
    expression: "(state = 'waiting') = (next_check_at is not null)",
  },
  { name: "payment_check_amount_check", expression: "amount > 0" },
  { name: "payment_check_asks_check", expression: "asks >= 0" },
  { name: "payment_check_place_tries_check", expression: "place_tries >= 0" },
];

// Every payment started at a gateway (issue 521): one row each, written before the shopper gets the
// gateway's page. Medusa deletes a payment session when the cart changes, while its page can still
// be paid, so what is needed to ask the gateway is kept here (docs/architecture/payment-check.md).
// `reference` is our session's own random id. `gateway_ids` holds the gateway's id of the payment
// and, for bKash, `account`: never the page's address or anything about the shopper. `asks` counts
// answers only. `created_at` starts the 24 and 72 hours.
export const PaymentCheck = model
  .define("payment_check", {
    id: model.id({ prefix: "paychk" }).primaryKey(),
    gateway: model.text(),
    mode: model.text(),
    reference: model.text(),
    cart_id: model.text().nullable(),
    amount: model.bigNumber(),
    gateway_ids: model.json(),
    state: model.text().default("waiting"),
    asks: model.number().default(0),
    place_tries: model.number().default(0),
    last_asked_at: model.dateTime().nullable(),
    next_check_at: model.dateTime().nullable(),
    emailed_at: model.dateTime().nullable(),
  })
  .indexes([
    { on: ["reference"], unique: true },
    { on: ["next_check_at"], where: "next_check_at is not null" },
  ])
  .checks(PAYMENT_CHECK_CHECKS);
