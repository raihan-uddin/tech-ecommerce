import type { MedusaContainer } from "@medusajs/framework/types";
import { Modules } from "@medusajs/framework/utils";
import { STAFF_RBAC_MODULE } from "../../modules/staff-rbac";
import type StaffRbacModuleService from "../../modules/staff-rbac/service";
import { MATRIX, OWNER_ROLE, type Matrix } from "./matrix";

/**
 * Seeds the ten default roles from the matrix (#282) and makes the first admin the Owner.
 * Idempotent: default roles are brought to the current matrix, custom roles are left alone,
 * and an existing Owner is never changed.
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
