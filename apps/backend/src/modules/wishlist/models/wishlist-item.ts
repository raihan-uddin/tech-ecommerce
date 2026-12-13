import { model } from "@medusajs/framework/utils";

/**
 * One product variant a signed-in customer saved (issue 196). Only the customer's own routes read
 * or change it (`/store/customers/me/wishlist`, filtered on the session's customer id). Guests keep
 * their list in the browser until they sign in. `added_amount` is the shown price when it was
 * saved (whole taka), so the account page can show that the price has dropped since.
 */
export const WishlistItem = model
  .define("wishlist_item", {
    id: model.id({ prefix: "wish" }).primaryKey(),
    customer_id: model.text(),
    variant_id: model.text(),
    product_id: model.text(),
    added_amount: model.number().nullable(),
  })
  .indexes([{ on: ["customer_id", "variant_id"], unique: true }]);
