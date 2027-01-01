import type { MedusaContainer } from "@medusajs/framework/types";
import { applyDefaultRoleChange, type DefaultRoleChange } from "../lib/rbac/default-role-changes";

/** The sales reports right (issue 452) for shops installed before it (issue 2023). */
export const change: DefaultRoleChange = {
  id: "2027-01-01-sales-reports",
  add: { owner: ["reports.view"], manager: ["reports.view"] },
};

export default async function run({ container }: { container: MedusaContainer }) {
  await applyDefaultRoleChange(container, change);
}
