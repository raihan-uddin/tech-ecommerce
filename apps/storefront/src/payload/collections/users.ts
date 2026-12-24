import { DEFAULT_ROLES } from "@technova/permissions";
import { type PostgresAdapter, sql } from "@payloadcms/db-postgres";
import { APIError, type CollectionConfig, type PayloadRequest } from "payload";
import { bilingual, say } from "../../lib/cms/admin-text.ts";
import { can, CMS_ROLES, manageStaff, roleFieldUpdate, selfOrManager } from "../access.ts";

// CMS accounts (ADR 0003 decision 10, launch stage): email + password, behind Cloudflare Access
// on admin.<domain> (the CMS is at /cms), which is the second factor. Each account has one role
// from the shared matrix.
// Single sign-on from Medusa replaces the passwords later (#292).

/** Passwords: at least 12 characters (Access is the second factor, not a reason for weak ones). */
export const MIN_PASSWORD = 12;

const LAST_OWNER = bilingual(
  "Keep at least one owner: make someone else owner first.",
  "অন্তত একজন মালিক থাকতে হবে। আগে অন্য কাউকে মালিকের রোল দিন।",
);

/** Runs SQL in this request's own transaction. */
async function inTransaction(req: PayloadRequest, statement: ReturnType<typeof sql>) {
  const id = await req.transactionID;
  const db = req.payload.db as unknown as PostgresAdapter;
  const session = id ? db.sessions[id] : undefined;
  // Outside a transaction the setting and the lock below would do nothing.
  if (!session) throw new Error("CMS: changing an account's access needs a transaction");
  await session.db.execute(statement);
}

const contextIds = (req: PayloadRequest, name: "leavingOwners" | "switchedAccounts") =>
  (req.context[name] ??= new Set<string>()) as Set<string>;

/**
 * Refuses to demote, switch off or delete the last owner who can sign in (a switched-off owner,
 * issue 580, does not count). The lock makes parallel requests wait for each other. A bulk edit
 * handles its accounts side by side in one transaction, so all of them are noted first. The
 * database refuses it as well (trigger users_keep_owner).
 */
async function keepAnOwner(req: PayloadRequest, id: number | string) {
  const leaving = contextIds(req, "leavingOwners").add(String(id));
  await inTransaction(req, sql`SELECT pg_advisory_xact_lock(580001)`);
  const { docs } = await req.payload.find({
    collection: "users",
    where: { and: [{ role: { equals: "owner" } }, { disabled: { not_equals: true } }] },
    depth: 0,
    pagination: false,
    req,
  });
  const working = docs.map((doc) => String(doc.id));
  if (working.includes(String(id)) && working.every((owner) => leaving.has(owner)))
    throw new APIError(say(req, LAST_OWNER), 400);
}

export const Users: CollectionConfig = {
  slug: "users",
  labels: {
    singular: bilingual("Staff account", "স্টাফ অ্যাকাউন্ট"),
    plural: bilingual("Staff accounts", "স্টাফ অ্যাকাউন্ট"),
  },
  admin: {
    useAsTitle: "email",
    defaultColumns: ["email", "name", "role", "disabled"],
    group: bilingual("Admin", "অ্যাডমিন"),
  },
  auth: {
    tokenExpiration: 8 * 60 * 60,
    // Sign-ins are sessions stored on the account (Payload's default), so they can be ended:
    // switching an account off removes them (issue 580). Do not turn this off.
    useSessions: true,
    maxLoginAttempts: 5,
    lockTime: 15 * 60 * 1000,
    cookies: { secure: process.env.NODE_ENV === "production", sameSite: "Lax" },
  },
  access: {
    read: selfOrManager,
    create: manageStaff,
    update: selfOrManager,
    delete: manageStaff,
    // Unlocking a locked account undoes the lockout below: the owner only.
    unlock: manageStaff,
    // Payload's admin asks this before it lets an account in: only CMS roles get in, and never
    // a switched-off account.
    admin: ({ req }) =>
      !req.user?.disabled && CMS_ROLES.includes(req.user?.role as (typeof CMS_ROLES)[number]),
  },
  hooks: {
    beforeOperation: [
      async ({ args, operation, req }) => {
        // No mail transport yet: a reset link could not be delivered. The owner sets passwords.
        if (operation === "forgotPassword")
          throw new APIError(
            say(
              req,
              bilingual(
                "Password reset by email is not available; ask the owner.",
                "ইমেইলে পাসওয়ার্ড রিসেট করার সুবিধা নেই। মালিকের সাথে যোগাযোগ করুন।",
              ),
            ),
            403,
          );
        if (operation !== "create" && operation !== "update") return;
        const data = (args as { data?: { email?: unknown; password?: unknown } }).data ?? {};
        if (typeof data.password === "string" && data.password.length < MIN_PASSWORD)
          throw new APIError(
            say(
              req,
              bilingual(
                `Use a password of at least ${MIN_PASSWORD} characters.`,
                `পাসওয়ার্ডে অন্তত ${MIN_PASSWORD} অক্ষর দিন।`,
              ),
            ),
            400,
          );
        // The first account (the owner) must be the address the installation named, so whoever
        // reaches an empty CMS first cannot claim it.
        if (operation === "create") {
          const { totalDocs } = await req.payload.count({ collection: "users", req });
          const owner = process.env.PAYLOAD_OWNER_EMAIL?.trim().toLowerCase();
          if (totalDocs === 0 && (!owner || String(data.email).trim().toLowerCase() !== owner))
            throw new APIError(
              say(
                req,
                bilingual(
                  "The first account must use the owner's address.",
                  "প্রথম অ্যাকাউন্টটি মালিকের ইমেইল ঠিকানা দিয়ে খুলতে হবে।",
                ),
              ),
              403,
            );
        }
      },
    ],
    beforeChange: [
      // The first account on an empty installation is the owner (it creates the others).
      async ({ data, operation, originalDoc, req }) => {
        if (operation === "create") {
          const { totalDocs } = await req.payload.count({ collection: "users", req });
          return totalDocs === 0 ? { ...data, role: "owner", disabled: false } : data;
        }
        const roleChanged = !!data.role && data.role !== originalDoc?.role;
        const switched = data.disabled != null && !!data.disabled !== !!originalDoc?.disabled;
        if (!roleChanged && !switched) return data;
        // Field access has already dropped both for anyone but the owner; checked again because
        // what follows lets the change through the database's own guard. No user = a script.
        if (req.user && !can(req.user, "staff.manage")) return data;
        const off = switched && !!data.disabled;
        if (off && req.user && String(req.user.id) === String(originalDoc.id))
          throw new APIError(
            say(
              req,
              bilingual(
                "You cannot switch off your own account.",
                "নিজের অ্যাকাউন্ট নিজে বন্ধ করা যায় না।",
              ),
            ),
            400,
          );
        if (off || (roleChanged && data.role !== "owner")) await keepAnOwner(req, originalDoc.id);
        // Tells the trigger users_keep_access that this transaction really changes the value. Any
        // other write (a sign-in, a self-save) keeps what is stored, however old its read was.
        if (roleChanged) await inTransaction(req, sql`SELECT set_config('cms.role', 'on', true)`);
        if (switched) {
          contextIds(req, "switchedAccounts").add(String(originalDoc.id));
          await inTransaction(req, sql`SELECT set_config('cms.switch', 'on', true)`);
        }
        return data;
      },
    ],
    beforeDelete: [({ id, req }) => keepAnOwner(req, id)],
    // A switched-off account cannot sign in (issue 580). This runs after the password check, so
    // it tells nothing to someone who does not know the password. Read again: the account may have
    // been switched off while the password was being checked.
    beforeLogin: [
      async ({ req, user }) => {
        const now = await req.payload.findByID({ collection: "users", id: user.id, depth: 0, req });
        if (now.disabled)
          throw new APIError(
            say(
              req,
              bilingual(
                "This account is switched off. Ask the owner.",
                "এই অ্যাকাউন্টটি বন্ধ করা আছে। মালিকের সাথে যোগাযোগ করুন।",
              ),
            ),
            403,
          );
      },
    ],
    afterChange: [
      // Switching an account off ends every session it has, in the same transaction; the next
      // request with an old cookie or token is not signed in (Payload checks the session list).
      // Switching it on does too: a sign-in under way at the switch-off may have left one.
      // No CMS audit log yet (#292): the change is written to the server log, without the address.
      async ({ doc, previousDoc, req }) => {
        if (!!doc.disabled === !!previousDoc?.disabled) return;
        await req.payload.db.updateOne({
          collection: "users",
          id: doc.id,
          data: { sessions: [] },
          req,
          returning: false,
        });
        // A self-save that raced a switch-off also gets here; it switched nothing.
        if (!contextIds(req, "switchedAccounts").has(String(doc.id))) return;
        req.payload.logger.info({
          msg: doc.disabled ? "CMS account switched off" : "CMS account switched on",
          account: doc.id,
          by: req.user?.id ?? null,
        });
      },
    ],
  },
  fields: [
    { name: "name", label: bilingual("Name", "নাম"), type: "text", required: true },
    {
      name: "role",
      label: bilingual("Role", "রোল"),
      type: "select",
      required: true,
      defaultValue: "writer",
      options: CMS_ROLES.map((role) => ({
        value: role,
        label: { en: DEFAULT_ROLES[role].name.en, "bn-BD": DEFAULT_ROLES[role].name.bn },
      })),
      access: { create: roleFieldUpdate, update: roleFieldUpdate },
      saveToJWT: true,
    },
    {
      // Offboarding without deleting (issue 580; the CMS half of #292): the account and what it
      // wrote stay, it cannot sign in and its sessions end. Only staff.manage (the owner) sets it.
      name: "disabled",
      type: "checkbox",
      defaultValue: false,
      label: { en: "Account switched off", "bn-BD": "অ্যাকাউন্ট বন্ধ" },
      access: { create: roleFieldUpdate, update: roleFieldUpdate },
      admin: {
        position: "sidebar",
        description: {
          en: "Tick to stop this person signing in. They are signed out at once; nothing they wrote is deleted. Untick to let them in again.",
          "bn-BD":
            "টিক দিলে এই ব্যক্তি আর লগইন করতে পারবেন না। সাথে সাথে লগআউট হয়ে যাবেন; তাঁর লেখা কিছুই মুছবে না। আবার ঢুকতে দিতে টিক তুলে দিন।",
        },
      },
    },
  ],
};
