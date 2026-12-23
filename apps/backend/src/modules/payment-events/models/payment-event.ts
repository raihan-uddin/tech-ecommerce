import { model } from "@medusajs/framework/utils";

// Issue 438: what a payment gateway's server sent us (SSLCOMMERZ's IPN), kept once per distinct
// notification after its signature was checked. Written by lib/payments/gateway-events.ts. The
// row is evidence for staff ("did the gateway tell us?"); nothing reads it to decide a payment.
export const PaymentEvent = model
  .define("payment_event", {
    id: model.id({ prefix: "pev" }).primaryKey(),
    /** The gateway's slug, e.g. "sslcommerz". */
    provider: model.text(),
    /** SHA-256 of the notification as sent: the same notification again is the same row. */
    event_hash: model.text(),
    /** Our payment reference in the notification (the session id without its prefix). */
    reference: model.text(),
    /** The notification's fields without card or wallet numbers and without its signature. */
    payload: model.json(),
    /** How often this notification arrived; `updated_at` is the last time. */
    deliveries: model.number().default(1),
  })
  .indexes([{ on: ["provider", "event_hash"], unique: true }, { on: ["reference"] }]);
