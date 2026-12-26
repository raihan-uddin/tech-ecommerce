import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { Modules } from "@medusajs/framework/utils";
import { STAFF_RBAC_MODULE } from "../../../modules/staff-rbac";
import type StaffRbacModuleService from "../../../modules/staff-rbac/service";

/**
 * GET /admin/delivery-people (`orders.fulfil`): the names of the staff whose account is switched
 * on, to choose who brings a parcel (own delivery, issue 483). Names only: no id, email or role.
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const [users, off] = await Promise.all([
    req.scope.resolve(Modules.USER).listUsers({}, { select: ["id", "first_name", "last_name"] }),
    req.scope
      .resolve<StaffRbacModuleService>(STAFF_RBAC_MODULE)
      .listStaffSecurities({ disabled: true }),
  ]);
  const disabled = new Set(off.map((s) => s.user_id));
  const names = users
    .filter((u) => !disabled.has(u.id))
    .map((u) => [u.first_name, u.last_name].filter(Boolean).join(" ").trim())
    .filter(Boolean);
  res.json({ names: [...new Set(names)].sort((a, b) => a.localeCompare(b)) });
}
