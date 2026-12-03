import { model } from "@medusajs/framework/utils";

// data-model.md §2.10. Append-only: no update/delete route, and a DB trigger rejects UPDATE and
// DELETE on this table (migration). Secrets are masked before they get here (lib/audit/mask.ts).
export const AuditEntry = model
  .define("audit_entry", {
    id: model.id({ prefix: "audit" }).primaryKey(),
    actor_user_id: model.text().nullable(), // null = system
    // Email at write time, so readers without staff access (Accounts) can see who it was.
    actor_email: model.text().nullable(),
    actor_role: model.text().nullable(), // role at the time
    breakglass: model.boolean().default(false),
    action: model.text(), // price.update, stock.adjust, role.change, order.cancel …
    entity_type: model.text(),
    entity_id: model.text().nullable(),
    before: model.json().nullable(),
    after: model.json().nullable(),
    ip: model.text().nullable(),
    user_agent: model.text().nullable(),
    source: model.enum(["medusa", "payload", "system"]).default("medusa"),
  })
  .indexes([
    { on: ["created_at"] },
    { on: ["entity_type", "entity_id"] },
    { on: ["actor_user_id"] },
  ]);
