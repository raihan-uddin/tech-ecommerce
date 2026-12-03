import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { STAFF_RBAC_MODULE } from "../../../modules/staff-rbac";
import type StaffRbacModuleService from "../../../modules/staff-rbac/service";

/** GET /admin/roles: every role with its names, descriptions and permission keys (#282). */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const roles = await req.scope
    .resolve<StaffRbacModuleService>(STAFF_RBAC_MODULE)
    .listRoles({}, { relations: ["permissions"], order: { created_at: "ASC" } });
  res.json({
    roles: roles.map((r) => ({
      key: r.key,
      name: r.name,
      description: r.description,
      is_default: r.is_default,
      base_role_key: r.base_role_key,
      permissions: r.permissions.map((p) => p.permission_key).sort(),
    })),
  });
}
