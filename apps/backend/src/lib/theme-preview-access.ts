import type { MedusaRequest } from "@medusajs/framework/http";
import { Modules } from "@medusajs/framework/utils";
import { STAFF_RBAC_MODULE } from "../modules/staff-rbac";
import type StaffRbacModuleService from "../modules/staff-rbac/service";
import { can } from "./rbac/guard";

/**
 * Whether the staff member a preview token was issued to may still preview (issue 358): the
 * account exists, is switched on, has a role, and that role has theme.view or theme.edit. Checked
 * on every use of a link or session token, so removing someone's access ends their preview at once.
 */
export async function mayPreview(scope: MedusaRequest["scope"], userId: string): Promise<boolean> {
  const [user] = await scope
    .resolve(Modules.USER)
    .listUsers({ id: userId }, { select: ["id"], take: 1 });
  if (!user) return false;
  const access = await scope.resolve<StaffRbacModuleService>(STAFF_RBAC_MODULE).getAccess(userId);
  if (access.disabled || !access.role) return false;
  return can(access, "theme.view") || can(access, "theme.edit");
}
