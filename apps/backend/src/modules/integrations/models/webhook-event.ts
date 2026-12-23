import { model } from "@medusajs/framework/utils";

/**
 * What handling an inbound event ended in; null until it is handled. One list for every source:
 * add a value here and to the table's check (a new migration) when a source needs another.
 */
export const WEBHOOK_OUTCOMES = ["updated", "unchanged", "unknown_parcel", "failed"] as const;
export type WebhookOutcome = (typeof WEBHOOK_OUTCOMES)[number];

export const OUTCOME_CHECK = `outcome is null or outcome in (${WEBHOOK_OUTCOMES.map((o) => `'${o}'`).join(", ")})`;

// Inbound events from outside services (#438): one row per event, whoever sent it. `source` is
// namespaced ("courier:pathao", "payment:bkash"); `(source, event_hash)` is unique, so an event
// sent twice is stored and acted on once and only counted again in `deliveries`. `reference` is
// what the event is about on our side (an order number), for looking events up. `payload` holds
// only the fields the source's code allows (ids, statuses, times: no name, phone or address).
// Rows not touched for 90 days are deleted (jobs/webhook-events-prune.ts).
export const WebhookEvent = model
  .define("webhook_event", {
    id: model.id({ prefix: "whev" }).primaryKey(),
    source: model.text(),
    event_hash: model.text(),
    reference: model.text().nullable(),
    payload: model.json(),
    outcome: model.text().nullable(),
    deliveries: model.number().default(1),
  })
  .indexes([{ on: ["source", "event_hash"], unique: true }, { on: ["reference"] }])
  .checks([{ name: "webhook_event_outcome_check", expression: OUTCOME_CHECK }]);
