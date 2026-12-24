import { model } from "@medusajs/framework/utils";

// What staff tell the customer about a return (issue 1835): why it was declined or cancelled
// (`message`), and that their work on a received return is finished (`finished_at`, no refund).
// At most one row per return, no row = nothing said. Its own table because Medusa soft-deletes a
// declined request, and a deleted return can no longer be updated. `return_id` is Medusa's return,
// without a foreign key or link (another module's table); the order, the customer and the state are
// read from there and never copied. Who wrote it is in the audit log, without the text.
// Rows are never soft-deleted: a removed message is null. Only lib/return-notice.ts writes here.
export const ReturnNotice = model
  .define("return_notice", {
    id: model.id({ prefix: "retnot" }).primaryKey(),
    return_id: model.text(),
    message: model.text().nullable(),
    finished_at: model.dateTime().nullable(),
  })
  .checks([
    { name: "return_notice_message_check", expression: "char_length(message) between 1 and 500" },
  ])
  .indexes([{ on: ["return_id"], unique: true, where: "deleted_at IS NULL" }]);
