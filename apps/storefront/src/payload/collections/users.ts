import { DEFAULT_ROLES } from "@technova/permissions";
import { APIError, type CollectionConfig, type PayloadRequest } from "payload";
import { CMS_ROLES, manageStaff, roleFieldUpdate, selfOrManager } from "../access.ts";

// CMS accounts (ADR 0003 decision 10, launch stage): email + password, behind Cloudflare Access
// on admin.<domain> (the CMS is at /cms), which is the second factor. Each account has one role
// from the shared matrix.
// Single sign-on from Medusa replaces the passwords later (#292).

/** Passwords: at least 12 characters (Access is the second factor, not a reason for weak ones). */
export const MIN_PASSWORD = 12;

/** Owners who can sign in: a switched-off owner (issue 580) does not count as "an owner left". */
const owners = (req: PayloadRequest) =>
  req.payload.count({
    collection: "users",
    where: { and: [{ role: { equals: "owner" } }, { disabled: { not_equals: true } }] },
    req,
  });
const LAST_OWNER = "Keep at least one owner: make someone else owner first.";

export const Users: CollectionConfig = {
  slug: "users",
  labels: { singular: "Staff account", plural: "Staff accounts" },
  admin: {
    useAsTitle: "email",
    defaultColumns: ["email", "name", "role", "disabled"],
    group: "Admin",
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
          throw new APIError("Password reset by email is not available; ask the owner.", 403);
        if (operation !== "create" && operation !== "update") return;
        const data = (args as { data?: { email?: unknown; password?: unknown } }).data ?? {};
        if (typeof data.password === "string" && data.password.length < MIN_PASSWORD)
          throw new APIError(`Use a password of at least ${MIN_PASSWORD} characters.`, 400);
        // The first account (the owner) must be the address the installation named, so whoever
        // reaches an empty CMS first cannot claim it.
        if (operation === "create") {
          const { totalDocs } = await req.payload.count({ collection: "users", req });
          const owner = process.env.PAYLOAD_OWNER_EMAIL?.trim().toLowerCase();
          if (totalDocs === 0 && (!owner || String(data.email).trim().toLowerCase() !== owner))
            throw new APIError("The first account must use the owner's address.", 403);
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
        // The last owner who can sign in is not demoted or switched off.
        const working = originalDoc?.role === "owner" && !originalDoc.disabled;
        const demoted = !!data.role && data.role !== "owner";
        const switchedOff = data.disabled === true && !originalDoc?.disabled;
        if (switchedOff && req.user && String(req.user.id) === String(originalDoc?.id))
          throw new APIError("You cannot switch off your own account.", 400);
        if (working && (demoted || switchedOff) && (await owners(req)).totalDocs <= 1)
          throw new APIError(LAST_OWNER, 400);
        return data;
      },
    ],
    beforeDelete: [
      async ({ id, req }) => {
        const doc = await req.payload.findByID({ collection: "users", id, req, depth: 0 });
        if (doc.role === "owner" && !doc.disabled && (await owners(req)).totalDocs <= 1)
          throw new APIError(LAST_OWNER, 400);
      },
    ],
    // A switched-off account cannot sign in (issue 580). This runs after the password check, so
    // it tells nothing to someone who does not know the password.
    beforeLogin: [
      ({ user }) => {
        if (user.disabled) throw new APIError("This account is switched off. Ask the owner.", 403);
      },
    ],
    afterChange: [
      // Switching an account off ends every session it has, in the same transaction; the next
      // request with an old cookie or token is not signed in (Payload checks the session list).
      // No CMS audit log yet (#292): the change is written to the server log, without the address.
      async ({ doc, previousDoc, req }) => {
        if (!!doc.disabled === !!previousDoc?.disabled) return;
        if (doc.disabled) {
          await req.payload.db.updateOne({
            collection: "users",
            id: doc.id,
            data: { sessions: [] },
            req,
            returning: false,
          });
        }
        req.payload.logger.info({
          msg: doc.disabled ? "CMS account switched off" : "CMS account switched on",
          account: doc.id,
          by: req.user?.id ?? null,
        });
      },
    ],
  },
  fields: [
    { name: "name", type: "text", required: true },
    {
      name: "role",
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
            "টিক দিলে এই ব্যক্তি আর সাইন ইন করতে পারবেন না। সঙ্গে সঙ্গে সাইন আউট হয়ে যাবেন; তাঁর লেখা কিছুই মুছবে না। আবার ঢুকতে দিতে টিক তুলে দিন।",
        },
      },
    },
  ],
};
