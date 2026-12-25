import type { MedusaContainer } from "@medusajs/framework/types";
import { applyDefaultRoleChange, type DefaultRoleChange } from "../lib/rbac/default-role-changes";

/** The media library rights (issue 808) for shops installed before them (issue 2023). */
export const change: DefaultRoleChange = {
  id: "2026-12-17-media-library",
  add: {
    owner: ["media.edit", "media.view"],
    manager: ["media.edit", "media.view"],
    order_manager: ["media.view"],
    sales_showroom: ["media.view"],
    warehouse_stock: ["media.view"],
    accounts: ["media.view"],
    content_seo: ["media.edit", "media.view"],
    writer: ["media.edit", "media.view"],
    support_readonly: ["media.view"],
    developer: ["media.view"],
  },
};

export default async function run({ container }: { container: MedusaContainer }) {
  await applyDefaultRoleChange(container, change);
}
