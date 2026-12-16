import { DEFAULT_ROLES } from "@technova/permissions";
import { APIError, type CollectionConfig, type PayloadRequest } from "payload";
import { CMS_ROLES, manageStaff, roleFieldUpdate, selfOrManager } from "../access.ts";

// CMS accounts (ADR 0003 decision 10, launch stage): email + password, behind Cloudflare Access
// on admin.<domain> (the CMS is at /cms), which is the second factor. Each account has one role
// from the shared matrix.
// Single sign-on from Medusa replaces the passwords later (#292).

/** Passwords: at least 12 characters (Access is the second factor, not a reason for weak ones). */
export const MIN_PASSWORD = 12;

const owners = (req: PayloadRequest) =>
  req.payload.count({ collection: "users", where: { role: { equals: "owner" } }, req });

export const Users: CollectionConfig = {
  slug: "users",
  labels: { singular: "Staff account", plural: "Staff accounts" },
  admin: { useAsTitle: "email", defaultColumns: ["email", "name", "role"], group: "Admin" },
  auth: {
    tokenExpiration: 8 * 60 * 60,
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
    // Payload's admin asks this before it lets an account in: only CMS roles get in.
    admin: ({ req }) => CMS_ROLES.includes(req.user?.role as (typeof CMS_ROLES)[number]),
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
          return totalDocs === 0 ? { ...data, role: "owner" } : data;
        }
        if (originalDoc?.role === "owner" && data.role && data.role !== "owner") {
          if ((await owners(req)).totalDocs <= 1)
            throw new APIError("Keep at least one owner: make someone else owner first.", 400);
        }
        return data;
      },
    ],
    beforeDelete: [
      async ({ id, req }) => {
        const doc = await req.payload.findByID({ collection: "users", id, req, depth: 0 });
        if (doc.role === "owner" && (await owners(req)).totalDocs <= 1)
          throw new APIError("Keep at least one owner: make someone else owner first.", 400);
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
  ],
};
