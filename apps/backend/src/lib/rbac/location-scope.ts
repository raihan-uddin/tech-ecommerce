import type { MedusaContainer } from "@medusajs/framework/types";
import { Modules } from "@medusajs/framework/utils";
import { STAFF_RBAC_MODULE } from "../../modules/staff-rbac";
import type StaffRbacModuleService from "../../modules/staff-rbac/service";
import type { StaffAccess } from "../../modules/staff-rbac/service";
import { outsideOwnLocation } from "./guard";
import { isLocationScoped } from "./matrix";

export type ScopeProblem = { status: 400 | 403; message: string };

/** Whether the role with this key is scoped to a location, a copy of such a role too (#287). */
export async function roleIsScoped(container: MedusaContainer, key: string): Promise<boolean> {
  if (!key.startsWith("custom_")) return isLocationScoped({ key });
  const [role] = await container
    .resolve<StaffRbacModuleService>(STAFF_RBAC_MODULE)
    .listRoles({ key }, { take: 1 });
  return !!role && isLocationScoped(role);
}

/**
 * Whether giving `role` with `locationId` is allowed for `actor` (#752): a Sales / Showroom or
 * Warehouse / Stock role has a location (`required`), and no other role has one; the location is one
 * of this shop's stock locations; and someone limited to a location (`staff.invite_limited`
 * with a location of their own) cannot give access to any other location. Used by the invite
 * and the role change, and again by the workflow that writes the role. Returns what to tell the
 * caller, or null.
 */
export async function locationScopeProblem(
  container: MedusaContainer,
  actor: StaffAccess,
  role: string,
  locationId: string | null | undefined,
  /** A location-scoped role must come with a location (an invite always; see the role change). */
  required = true,
): Promise<ScopeProblem | null> {
  const scoped = await roleIsScoped(container, role);
  if (scoped && !locationId && required)
    return { status: 400, message: "A location is required for this role." };
  if (!scoped && locationId) {
    return {
      status: 400,
      message: "Location scope only applies to Sales / Showroom and Warehouse / Stock roles.",
    };
  }
  if (!locationId) return null;
  if (outsideOwnLocation(actor, locationId)) {
    return { status: 403, message: "You can only give access to your own location." };
  }
  const [found] = await container
    .resolve(Modules.STOCK_LOCATION)
    .listStockLocations({ id: [locationId] }, { select: ["id"], take: 1 });
  if (!found) return { status: 400, message: "Unknown location." };
  return null;
}
