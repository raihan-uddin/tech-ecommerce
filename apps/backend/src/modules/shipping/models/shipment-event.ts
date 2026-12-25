import { model } from "@medusajs/framework/utils";

/**
 * What staff may say about a parcel a courier's API does not report on. One list for the
 * database, the route and the form; a new one needs a migration. "Delivered" is not here: that is
 * core's own `delivered_at`. "Returned" waits for its cash rule (#499).
 */
export const STAFF_EVENT_STATUSES = ["at_hub", "out_for_delivery", "failed_attempt"] as const;
export type StaffEventStatus = (typeof STAFF_EVENT_STATUSES)[number];
export const MAX_BRANCH = 80;
export const MAX_NOTE = 500;

const trimmed = (column: string, max: number) =>
  `${column} is null or char_length(btrim(${column})) between 1 and ${max}`;

/** Name → expression. A test checks that the migration has the same ones. */
export const EVENT_CHECKS = {
  shipment_event_status_check: `status is null or status in (${STAFF_EVENT_STATUSES.map((s) => `'${s}'`).join(", ")})`,
  shipment_event_content_check: "status is not null or note is not null",
  shipment_event_branch_check: "branch is null or status is not null",
  shipment_event_public_check: "note_public = false or note is not null",
  shipment_event_branch_length_check: trimmed("branch", MAX_BRANCH),
  shipment_event_note_length_check: trimmed("note", MAX_NOTE),
};

// What staff enter about a parcel sent by hand or by the shop's own people (issue 483): a status
// with an optional branch, a note, or both. Kept as long as the order. Packed, handed over and
// delivered are core's own dates and are never copied here. `fulfillment_id` is another module's
// table: plain text, no foreign key. The id is made from the parcel and the form's key
// (lib/parcel-events.ts), so a form sent twice is one row. `deleted_at` = withdrawn by staff.
// A note is for staff only unless `note_public`; the personal-data erase empties it.
export const ShipmentEvent = model
  .define("shipment_event", {
    id: model.id({ prefix: "shev" }).primaryKey(),
    fulfillment_id: model.text(),
    status: model.text().nullable(),
    branch: model.text().nullable(),
    note: model.text().nullable(),
    note_public: model.boolean().default(false),
    /** When it happened, which staff may learn later: not the same as `created_at`. */
    happened_at: model.dateTime(),
    /** Staff user id. */
    created_by: model.text().nullable(),
  })
  .indexes([{ on: ["fulfillment_id", "happened_at"] }])
  .checks(Object.entries(EVENT_CHECKS).map(([name, expression]) => ({ name, expression })));
