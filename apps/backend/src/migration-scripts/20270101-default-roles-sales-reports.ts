import type { MedusaContainer } from "@medusajs/framework/types";
import { applyDefaultRoleChange, type DefaultRoleChange } from "../lib/rbac/default-role-changes";

/**
 * The sales reports right (issue 452; Owner, Manager and Accounts, owner 2 Jan 2027) for shops
 * installed before it (issue 2023). Only adds: a role that has it already is left alone, a second
 * run changes nothing, no right is taken away and the shop's own roles are never touched
 * (applyDefaultRoleChange).
 */
export const change: DefaultRoleChange = {
  id: "2027-01-01-sales-reports",
  add: { owner: ["reports.view"], manager: ["reports.view"], accounts: ["reports.view"] },
};

export default async function run({ container }: { container: MedusaContainer }) {
  await applyDefaultRoleChange(container, change);
}
