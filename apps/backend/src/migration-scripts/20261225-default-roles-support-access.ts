import type { MedusaContainer } from "@medusajs/framework/types";
import { applyDefaultRoleChange, type DefaultRoleChange } from "../lib/rbac/default-role-changes";

/**
 * The Developer role no longer changes settings or connectors by itself (issue 291): the Owner
 * adds these rights to a support access when they are needed.
 */
export const change: DefaultRoleChange = {
  id: "2026-12-25-support-access",
  remove: { developer: ["integrations.keys.edit", "settings.edit"] },
};

export default async function run({ container }: { container: MedusaContainer }) {
  await applyDefaultRoleChange(container, change);
}
