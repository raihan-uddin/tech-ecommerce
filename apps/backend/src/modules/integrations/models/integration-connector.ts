import { model } from "@medusajs/framework/utils";

// #432 (launch part). One row per connector slug, created on first save. `credentials` holds the
// secret fields as one encrypted envelope (lib/secrets/encryption.ts), never plain text.
export const IntegrationConnector = model.define("integration_connector", {
  id: model.id({ prefix: "intc" }).primaryKey(),
  slug: model.text().unique(), // a key of CONNECTORS (catalog.ts), e.g. "email"
  environment: model.enum(["sandbox", "live"]).default("sandbox"),
  enabled: model.boolean().default(false),
  settings: model.json().nullable(), // public, non-secret settings (validated per connector)
  credentials: model.text().nullable(), // encrypted JSON {field: value}
  last_test_at: model.dateTime().nullable(),
  last_test_ok: model.boolean().nullable(),
  last_test_message: model.text().nullable(),
});
