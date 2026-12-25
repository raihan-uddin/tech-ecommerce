import type { MedusaContainer } from "@medusajs/framework/types";
import { Modules } from "@medusajs/framework/utils";
import { STAFF_RBAC_MODULE } from "../../modules/staff-rbac";
import type StaffRbacModuleService from "../../modules/staff-rbac/service";
import { setRolePermissionsWorkflow } from "../../workflows/staff/roles";
import { isDeniedForCustomRole, MATRIX, OWNER_ROLE, type Matrix } from "./matrix";

/**
 * Seeds the ten default roles from the matrix (#282) and makes the first admin the Owner.
 * Idempotent: default roles are brought to the current matrix, and an existing Owner is never
 * changed. The shop's own roles (#287) lose only the keys own roles may no longer have, with an
 * entry in the activity log.
 */
export async function seedRoles(container: MedusaContainer, matrix: Matrix = MATRIX) {
  const rbac = container.resolve<StaffRbacModuleService>(STAFF_RBAC_MODULE);
  const result = await rbac.upsertDefaultRoles(
    Object.entries(matrix.roles).map(([key, r]) => ({
      key,
      name: r.name,
      description: r.description,
      permissions: r.permissions,
    })),
  );

  const own = await rbac.listRoles(
    { is_default: false },
    { relations: ["permissions"], take: null },
  );
  for (const role of own) {
    const keys = role.permissions.map((p) => p.permission_key);
    const permissions = keys.filter((k) => !isDeniedForCustomRole(k));
    if (permissions.length === keys.length) continue;
    await setRolePermissionsWorkflow(container).run({
      input: { key: role.key, permissions, actor: { user_id: null, role: null } },
    });
  }

  let ownerAssigned: string | null = null;
  const [ownerRole] = await rbac.listRoles({ key: OWNER_ROLE }, { relations: ["users"] });
  if (ownerRole && ownerRole.users.length === 0) {
    const [firstUser] = await container
      .resolve(Modules.USER)
      .listUsers({}, { order: { created_at: "ASC" }, take: 1 });
    if (firstUser) {
      const [hasRole] = await rbac.listUserRoles({ user_id: firstUser.id });
      if (!hasRole) {
        await rbac.setUserRole(firstUser.id, OWNER_ROLE);
        ownerAssigned = firstUser.email;
      }
    }
  }
  return { ...result, ownerAssigned };
}
