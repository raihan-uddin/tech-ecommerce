import { model } from "@medusajs/framework/utils";

export const EXPECTED_RESTOCK_STATUSES = ["open", "received", "cancelled"] as const;
export type ExpectedRestockStatus = (typeof EXPECTED_RESTOCK_STATUSES)[number];

// Stock a supplier is due to deliver (issue 319): the shop shows "Expected ~date" on a sold-out
// product only while an open record whose date has not passed exists. Staff only: the supplier
// and the reference never leave the admin API. `expected_date` is a calendar day (`YYYY-MM-DD`,
// the shop's day), not a moment, so it is text. Real purchase orders replace this table later
// (issue 417).
export const ExpectedRestock = model
  .define("expected_restock", {
    id: model.id({ prefix: "exrs" }).primaryKey(),
    variant_id: model.text().index(),
    quantity: model.number(),
    expected_date: model.text(),
    supplier_name: model.text().nullable(),
    reference: model.text().nullable(),
    status: model.enum([...EXPECTED_RESTOCK_STATUSES]).default("open"),
    /** Units put into stock when the record was closed as received. */
    received_quantity: model.number().nullable(),
  })
  .checks([
    { name: "expected_restock_quantity_check", expression: "quantity > 0" },
    {
      name: "expected_restock_expected_date_check",
      expression: "expected_date ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'",
    },
  ]);
