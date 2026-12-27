import { model } from "@medusajs/framework/utils";
import { BUILDERS } from "../builders";

export const PACKAGE_STATUSES = ["ok", "blocked", "incomplete"] as const;

/**
 * A builder package a signed-in customer saved (issues 607, 225; Figma F-30). Only the customer's
 * own routes read or change it (`/store/customers/me/packages`, filtered on the session's customer
 * id). `request` (the builder's answers and the parts the engine chose) is the source of truth:
 * the list prices it again. The `*_at_save` fields are what the server priced when it was saved,
 * so the account page can show "↓ ৳200 since saved". Draft or quoted is not stored: a package is
 * quoted while a quotation that is not expired or cancelled points at it. `builder` says which
 * rules price `request` (issue 609).
 */
export const SavedPackage = model
  .define("saved_package", {
    id: model.id({ prefix: "spkg" }).primaryKey(),
    customer_id: model.text(),
    name: model.text(),
    builder: model.enum([...BUILDERS]).default("cctv"),
    request: model.json(),
    total_at_save: model.number(),
    lines_at_save: model.json(),
    status_at_save: model.enum([...PACKAGE_STATUSES]),
  })
  .indexes([{ on: ["customer_id"] }]);
