import { model } from "@medusajs/framework/utils";

// data-model.md §2.8: one row per setting key; the value is validated by the key's zod schema
// (packages/clients/src/settings.ts) before every write.
export const ShopSetting = model.define("shop_setting", {
  id: model.id({ prefix: "sset" }).primaryKey(),
  key: model.text().unique(), // business, stock, demand, checkout, tax, delivery, order_alerts, couriers
  value: model.json(),
  updated_by: model.text().nullable(), // user id; null = seed
});
