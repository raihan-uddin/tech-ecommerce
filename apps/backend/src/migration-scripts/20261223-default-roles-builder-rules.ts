import type { MedusaContainer } from "@medusajs/framework/types";
import { applyDefaultRoleChange, type DefaultRoleChange } from "../lib/rbac/default-role-changes";

/** The Package Builder rules right (issue 566) for shops installed before it (issue 2023). */
export const change: DefaultRoleChange = {
  id: "2026-12-23-builder-rules",
  add: { owner: ["builder.edit"], developer: ["builder.edit"] },
};

export default async function run({ container }: { container: MedusaContainer }) {
  await applyDefaultRoleChange(container, change);
}
