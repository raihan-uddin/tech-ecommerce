import type { MedusaContainer } from "@medusajs/framework/types";
import { applyDefaultRoleChange, type DefaultRoleChange } from "../lib/rbac/default-role-changes";

/** Accounts exports the activity log (issue 732), for shops installed before that (issue 2023). */
export const change: DefaultRoleChange = {
  id: "2026-12-17-audit-export",
  add: { accounts: ["audit.export"] },
};

export default async function run({ container }: { container: MedusaContainer }) {
  await applyDefaultRoleChange(container, change);
}
