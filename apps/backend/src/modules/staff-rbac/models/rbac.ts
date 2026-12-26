import { model } from "@medusajs/framework/utils";

// data-model.md §2.9 (launch, minimal). Permission keys are code (packages/permissions); the DB
// stores which keys each role has. user_id columns hold Medusa user ids (read by id, no FK).

export const Role = model.define("staff_role", {
  id: model.id({ prefix: "srole" }).primaryKey(),
  key: model.text().unique(), // owner, manager, … or custom_<random id>
  name: model.json(), // {en, bn}
  description: model.json(), // {en, bn}
  is_default: model.boolean().default(false), // default roles: written by the seed, later changed only by a step (lib/rbac/default-role-changes.ts); custom never
  base_role_key: model.text().nullable(), // custom roles: the default role they were copied from
  mfa_required: model.boolean().default(false), // must sign in with a code (issue 289); the seed leaves it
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

export const StaffSecurity = model
  .define("staff_security", {
    id: model.id({ prefix: "ssec" }).primaryKey(),
    user_id: model.text().unique(),
    disabled: model.boolean().default(false), // offboarding; Developer accounts start disabled
    // Sessions and tokens issued before this time are refused (#290). Set when the account is
    // switched off; never cleared, so switching it back on does not revive an old session.
    sessions_revoked_at: model.dateTime().nullable(),
    // The support access the Owner gave a Developer account (issue 291): all five are set while
    // it runs and cleared when it ends. Its history is in the activity log (`breakglass.*`).
    support_started_at: model.dateTime().nullable(),
    support_ends_at: model.dateTime().nullable(),
    support_reason: model.text().nullable(),
    support_granted_by: model.text().nullable(), // user id
    support_extras: model.array().nullable(), // SUPPORT_EXTRAS keys, for this access only
  })
  .checks([
    {
      name: "staff_security_support_check",
      expression:
        "num_nulls(support_started_at, support_ends_at, support_reason, support_granted_by, support_extras) = 5 or (num_nulls(support_started_at, support_ends_at, support_reason, support_granted_by, support_extras) = 0 and disabled and support_ends_at > support_started_at and support_ends_at - support_started_at <= interval '72 hours' and char_length(support_reason) between 10 and 500)",
    },
  ]);

/**
 * Wrong staff passwords for one account from one network, and from all networks together
 * (`network` "*"), with the lock they led to (issue 288). `account_key` is a keyed hash of the
 * normalised email, never the email: rows exist for addresses with no account too, so the
 * sign-in answer and its timing say nothing about which addresses are staff. Written with atomic
 * SQL in lib/staff/login-lockout.ts.
 */
export const StaffLoginLock = model
  .define("staff_login_lock", {
    id: model.id({ prefix: "sllock" }).primaryKey(),
    account_key: model.text(),
    network: model.text(), // IPv4 /24 or IPv6 /64; "*" = every network
    failures: model.number().default(0),
    window_started_at: model.dateTime(),
    locked_until: model.dateTime().nullable(),
  })
  .indexes([{ on: ["account_key", "network"], unique: true }]);

/** Hashes of a staff login's earlier passwords, newest kept (issue 288). Hashes only. */
export const StaffPasswordHistory = model.define("staff_password_history", {
  id: model.id({ prefix: "spwh" }).primaryKey(),
  account_key: model.text().index(),
  password_hash: model.text(),
});

/**
 * One staff sign-in (issue 288). Its id is the `sid` claim of the token and of every token
 * refreshed from it; the sign-in time never moves, so a refresh cannot outlive the 10 hours.
 */
export const StaffSession = model.define("staff_session", {
  id: model.id({ prefix: "ssess" }).primaryKey(),
  user_id: model.text().index(),
  signed_in_at: model.dateTime(),
  last_seen_at: model.dateTime(),
  ended_at: model.dateTime().nullable(),
  end_reason: model.text().nullable(), // idle | absolute | signed_out | revoked
});

/**
 * The staff sign-in log (issue 288): sign-ins, wrong passwords, locks, reset links asked for and
 * used, sessions that ran out. Not in the activity log: that one is append-only and kept for
 * ever, and these rows hold the address and browser of anyone who submits the sign-in form, so
 * they are deleted after 180 days. `user_id` for a staff account, else only `email_hash`.
 */
export const StaffSignInLog = model
  .define("staff_sign_in_log", {
    id: model.id({ prefix: "ssil" }).primaryKey(),
    action: model.text(), // auth.login | auth.login_failed | auth.lockout | auth.password_reset_* | auth.session_expired | auth.entries_left_out (detail: which and how many)
    user_id: model.text().nullable(),
    email_hash: model.text().nullable(),
    detail: model.text().nullable(), // wrong_password | locked | network | account | idle | absolute | two_factor_pending | two_factor | switched_off
    ip: model.text().nullable(),
    user_agent: model.text().nullable(),
  })
  .indexes([{ on: ["created_at"] }, { on: ["user_id"] }]);
