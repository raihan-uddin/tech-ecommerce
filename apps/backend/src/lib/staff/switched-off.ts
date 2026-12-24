import type { MedusaContainer } from "@medusajs/framework/types";
import { STAFF_RBAC_MODULE } from "../../modules/staff-rbac/key";
import type StaffRbacModuleService from "../../modules/staff-rbac/service";

/**
 * A switched-off account still passes the password check and the two-factor step; every admin
 * route then refuses it.
 */
export async function isSwitchedOff(scope: MedusaContainer, userId: string): Promise<boolean> {
  const [security] = await scope
    .resolve<StaffRbacModuleService>(STAFF_RBAC_MODULE)
    .listStaffSecurities({ user_id: userId }, { select: ["disabled"] });
  return !!security?.disabled;
}
