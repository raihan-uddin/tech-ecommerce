import { model } from "@medusajs/framework/utils";

// Courier status callbacks (#438, #856): one row per callback accepted at
// POST /hooks/couriers/:courier, as the courier sent it. `event_hash` (courier + body) is unique,
// so a callback sent twice is stored and acted on once. Rows are deleted after 90 days
// (jobs/courier-status.ts). The couriers' callbacks hold ids and statuses, no customer details.
export const CourierWebhookEvent = model.define("courier_webhook_event", {
  id: model.id({ prefix: "cwev" }).primaryKey(),
  courier: model.text(),
  event_hash: model.text().unique(),
  payload: model.json(),
  // null until handled; then "updated", "unchanged", "unknown_parcel" or "failed".
  outcome: model.text().nullable(),
});
