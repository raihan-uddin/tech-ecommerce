import { model } from "@medusajs/framework/utils";

// A staff question about one product ("is this per metre or per roll?", "listed twice"). Staff
// only: this is deliberately NOT product metadata, which the Store API publishes. One row per
// product; flagging again reopens it. `reasons` are codes from lib/product-checks, `status` is
// "open" or "checked" (the check below).
export const ProductCheck = model
  .define("product_check", {
    id: model.id({ prefix: "pchk" }).primaryKey(),
    product_id: model.text().unique(),
    reasons: model.json(),
    note: model.text().nullable(),
    status: model.text().default("open").index(),
    flagged_by: model.text().nullable(),
    flagged_at: model.dateTime(),
    checked_by: model.text().nullable(),
    checked_at: model.dateTime().nullable(),
  })
  .checks([{ name: "product_check_status_check", expression: "status in ('open', 'checked')" }]);
