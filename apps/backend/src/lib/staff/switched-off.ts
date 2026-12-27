import type { MedusaContainer } from "@medusajs/framework/types";
import { STAFF_RBAC_MODULE } from "../../modules/staff-rbac/key";
import type StaffRbacModuleService from "../../modules/staff-rbac/service";

/**
 * A switched-off account still passes the password check and the two-factor step; every admin
 * route then refuses it. A Developer account is off unless support access runs (issue 291).
 */
export async function isSwitchedOff(scope: MedusaContainer, userId: string): Promise<boolean> {
  const rbac = scope.resolve<StaffRbacModuleService>(STAFF_RBAC_MODULE);
  return (await rbac.getAccess(userId)).disabled;
}
