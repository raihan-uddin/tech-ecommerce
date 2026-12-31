import { model } from "@medusajs/framework/utils";

/**
 * The counter of the order and invoice numbers without gaps (issue 2271; the design is
 * docs/architecture/order-numbers.md §5.2). One row, or none while a shop still takes its numbers
 * from Medusa's sequence. The number itself is stored on the order only (`order.display_id`).
 *
 * `spare` is `integer[]` in the database: the migration sets it, because Medusa's `model.array()`
 * only knows `text[]` (that is also what the snapshot says). A check cannot see a number that is
 * in `spare` twice; the function that writes it refuses that.
 */
export const OrderNumberCounter = model
  .define("order_number_counter", {
    id: model.text().primaryKey(), // always "order"
    first_number: model.number(), // first number of the series without gaps
    last_number: model.number(), // highest number given; first_number - 1 when none is
    spare: model.array().default([]), // numbers that came back and are given out next
  })
  .checks([
    { name: "order_number_counter_id_check", expression: "id = 'order'" },
    { name: "order_number_counter_first_number_check", expression: "first_number > 0" },
    {
      name: "order_number_counter_last_number_check",
      expression: "last_number >= first_number - 1",
    },
    {
      name: "order_number_counter_spare_check",
      expression:
        "first_number <= all(spare) and last_number >= all(spare) and array_position(spare, null) is null",
    },
  ]);
