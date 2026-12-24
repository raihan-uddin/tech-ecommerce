import { model } from "@medusajs/framework/utils";

// data-model.md §2.9 (launch, minimal). Permission keys are code (packages/permissions); the DB
// stores which keys each role has. user_id columns hold Medusa user ids (read by id, no FK).

export const Role = model.define("staff_role", {
  id: model.id({ prefix: "srole" }).primaryKey(),
  key: model.text().unique(), // owner, manager, … or custom_<random id>
  name: model.json(), // {en, bn}
  description: model.json(), // {en, bn}
  is_default: model.boolean().default(false), // default roles are updated by the seed; custom never
  base_role_key: model.text().nullable(), // custom roles: the default role they were copied from
  permissions: model.hasMany(() => RolePermission, { mappedBy: "role" }),
  users: model.hasMany(() => UserRole, { mappedBy: "role" }),
});

export const RolePermission = model
  .define("staff_role_permission", {
    id: model.id({ prefix: "srperm" }).primaryKey(),
    role: model.belongsTo(() => Role, { mappedBy: "permissions" }),
    permission_key: model.text(),
  })
  .indexes([{ on: ["role_id", "permission_key"], unique: true }]);

/** One role per user (plus optional showroom / warehouse scope for location-scoped roles, #752). */
export const UserRole = model.define("staff_user_role", {
  id: model.id({ prefix: "surole" }).primaryKey(),
  user_id: model.text().unique(),
  role: model.belongsTo(() => Role, { mappedBy: "users" }),
  location_id: model.text().nullable(),
});

export const StaffSecurity = model.define("staff_security", {
  id: model.id({ prefix: "ssec" }).primaryKey(),
  user_id: model.text().unique(),
  disabled: model.boolean().default(false), // offboarding; Developer accounts start disabled
  // Sessions and tokens issued before this time are refused (#290). Set when the account is
  // switched off; never cleared, so switching it back on does not revive an old session.
  sessions_revoked_at: model.dateTime().nullable(),
  // failed_logins / locked_until (login lockout) are added with that feature (post-launch).
});
