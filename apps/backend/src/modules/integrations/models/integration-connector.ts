import { model } from "@medusajs/framework/utils";

// #432 (launch part). One row per connector slug, created on first save. Non-secret field values
// live in `settings`; secret ones in `credentials`, one encrypted envelope
// (lib/secrets/encryption.ts), never plain text.
export const IntegrationConnector = model.define("integration_connector", {
  id: model.id({ prefix: "intc" }).primaryKey(),
  slug: model.text().unique(), // a key of CONNECTORS (catalog.ts), e.g. "email"
  settings: model.json().nullable(), // {field: string}, non-secret
  credentials: model.text().nullable(), // encrypted JSON {field: string}
  last_test_at: model.dateTime().nullable(),
  last_test_ok: model.boolean().nullable(),
  last_test_message: model.text().nullable(),
});
