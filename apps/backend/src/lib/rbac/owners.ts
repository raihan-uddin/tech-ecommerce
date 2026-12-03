import type { MedusaNextFunction, MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import type { MedusaContainer } from "@medusajs/framework/types";
import { MedusaError, Modules } from "@medusajs/framework/utils";
import { STAFF_RBAC_MODULE } from "../../modules/staff-rbac";
import type StaffRbacModuleService from "../../modules/staff-rbac/service";
import { OWNER_ROLE } from "./matrix";

/** Lock key for every change that can remove an active Owner (role change, disable, delete). */
export const OWNER_LOCK = "staff-rbac:owners";

/** Owners whose user still exists and whose account is switched on. */
export async function activeOwnerIds(container: MedusaContainer): Promise<string[]> {
  const rbac = container.resolve<StaffRbacModuleService>(STAFF_RBAC_MODULE);
  const [owner] = await rbac.listRoles({ key: OWNER_ROLE }, { relations: ["users"] });
  const ids = owner?.users.map((u) => u.user_id) ?? [];
  if (!ids.length) return [];
  const [users, disabled] = await Promise.all([
    container.resolve(Modules.USER).listUsers({ id: ids }, { select: ["id"] }),
    rbac.listStaffSecurities({ user_id: ids, disabled: true }),
  ]);
  const off = new Set(disabled.map((s) => s.user_id));
  return users.map((u) => u.id).filter((id) => !off.has(id));
}

/** Throws when `userId` is the only active Owner (security review M1). */
export async function assertNotLastActiveOwner(container: MedusaContainer, userId: string) {
  const owners = await activeOwnerIds(container);
  if (owners.length === 1 && owners[0] === userId) {
    throw new MedusaError(
      MedusaError.Types.NOT_ALLOWED,
      "The shop needs an active Owner: give another user the Owner role first.",
    );
  }
}

/** DELETE /admin/users/:id (core route): refuse deleting the last active Owner. */
export async function protectLastOwner(
  req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
) {
  try {
    await withOwnerLock(req.scope, () => assertNotLastActiveOwner(req.scope, req.params.id!));
  } catch (err) {
    res.status(400).json({ type: "not_allowed", message: (err as Error).message });
    return;
  }
  next();
}

/** Runs `fn` while no other Owner-affecting change can run (check and write stay together). */
export function withOwnerLock<T>(container: MedusaContainer, fn: () => Promise<T>): Promise<T> {
  return container.resolve(Modules.LOCKING).execute(OWNER_LOCK, fn, { timeout: 10 });
}
