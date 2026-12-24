import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { Modules } from "@medusajs/framework/utils";
import { can, staffAccess } from "../../../lib/rbac/guard";
import { accountKey, locksOf, pgOf } from "../../../lib/staff/login-lockout";
import { staffClock } from "../../../lib/staff/login-settings";
import { usersWithTwoFactor } from "../../../lib/staff/two-factor";
import { STAFF_RBAC_MODULE } from "../../../modules/staff-rbac";
import type StaffRbacModuleService from "../../../modules/staff-rbac/service";

/**
 * GET /admin/staff (`staff.manage` or `staff.invite_limited`, #282/#286): every staff account
 * with its role (null = none yet), whether it is switched off and, for `staff.manage` only, when
 * its sign-in is locked after wrong passwords (issue 288): until when and whether for every
 * network (`locked` is null for everyone else). `mfa`, also for `staff.manage` only: whether they
 * have two-factor authentication set up (issue 289). Oldest first.
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const users = await req.scope
    .resolve(Modules.USER)
    .listUsers({}, { order: { created_at: "ASC" } });
  const ids = users.map((u) => u.id);
  const rbac = req.scope.resolve<StaffRbacModuleService>(STAFF_RBAC_MODULE);
  const [roles, security] = ids.length
    ? await Promise.all([
        rbac.listUserRoles({ user_id: ids }, { relations: ["role"] }),
        rbac.listStaffSecurities({ user_id: ids }),
      ])
    : [[], []];
  const emails = users.map((u) => accountKey(u.email));
  // Whose sign-in is locked is for those who can unlock it (security review of PR 1690).
  const manages = can(staffAccess(req), "staff.manage");
  const mfa = manages ? await usersWithTwoFactor(req.scope) : null;
  const locks = manages
    ? await locksOf(pgOf(req.scope), emails, staffClock.now())
    : new Map<string, never>();
  const roleOf = new Map(roles.map((r) => [r.user_id, r.role.key]));
  const locationOf = new Map(roles.map((r) => [r.user_id, r.location_id ?? null]));
  const disabled = new Map(security.map((s) => [s.user_id, s.disabled]));
  res.json({
    staff: users.map((u) => ({
      id: u.id,
      email: u.email,
      first_name: u.first_name,
      last_name: u.last_name,
      role: roleOf.get(u.id) ?? null,
      location_id: locationOf.get(u.id) ?? null,
      disabled: disabled.get(u.id) ?? false,
      locked: locks.get(accountKey(u.email)) ?? null,
      mfa: mfa && mfa.has(u.id),
      created_at: u.created_at,
    })),
  });
}
