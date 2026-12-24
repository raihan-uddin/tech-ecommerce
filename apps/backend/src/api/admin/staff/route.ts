import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { Modules } from "@medusajs/framework/utils";
import { can, staffAccess } from "../../../lib/rbac/guard";
import { DEVELOPER_ROLE } from "../../../lib/rbac/matrix";
import { accountKey, locksOf, pgOf } from "../../../lib/staff/login-lockout";
import { staffClock } from "../../../lib/staff/login-settings";
import { STAFF_RBAC_MODULE } from "../../../modules/staff-rbac";
import type StaffRbacModuleService from "../../../modules/staff-rbac/service";
import { runningSupport } from "../../../modules/staff-rbac/service";

/**
 * GET /admin/staff (`staff.manage` or `staff.invite_limited`, #282/#286): every staff account
 * with its role (null = none yet), whether it is switched off and, for `staff.manage` only, when
 * its sign-in is locked after wrong passwords (issue 288): until when and whether for every
 * network (`locked` is null for everyone else). For Developer accounts, also `staff.manage` only
 * (issue 291): `support`, the running support access with its reason, and `two_factor`, whether
 * their second sign-in step is set up. Oldest first.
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
  const locks = manages
    ? await locksOf(pgOf(req.scope), emails, staffClock.now())
    : new Map<string, never>();
  const roleOf = new Map(roles.map((r) => [r.user_id, r.role.key]));
  const locationOf = new Map(roles.map((r) => [r.user_id, r.location_id ?? null]));
  const securityOf = new Map(security.map((s) => [s.user_id, s]));
  const developers = roles.filter((r) => r.role.key === DEVELOPER_ROLE).map((r) => r.user_id);
  const secured = manages ? await withTwoFactor(req, developers) : new Set<string>();
  const accountOf = (id: string) => {
    const row = securityOf.get(id);
    if (roleOf.get(id) !== DEVELOPER_ROLE) return { disabled: row?.disabled ?? false };
    const support = runningSupport(row);
    return {
      disabled: (row?.disabled ?? false) || !support,
      ...(manages ? { support, two_factor: secured.has(id) } : {}),
    };
  };
  res.json({
    staff: users.map((u) => ({
      id: u.id,
      email: u.email,
      first_name: u.first_name,
      last_name: u.last_name,
      role: roleOf.get(u.id) ?? null,
      location_id: locationOf.get(u.id) ?? null,
      ...accountOf(u.id),
      locked: locks.get(accountKey(u.email)) ?? null,
      created_at: u.created_at,
    })),
  });
}

/** Which of these users have a second sign-in step switched on. */
async function withTwoFactor(req: MedusaRequest, userIds: string[]): Promise<Set<string>> {
  if (!userIds.length) return new Set();
  const { rows } = await pgOf(req.scope).raw(
    `select distinct i.app_metadata->>'user_id' as user_id
       from auth_mfa_factor f join auth_identity i on i.id = f.auth_identity_id
      where f.status = 'enabled' and f.deleted_at is null and i.deleted_at is null
        and i.app_metadata->>'user_id' = any(?)`,
    [userIds],
  );
  return new Set((rows as { user_id: string }[]).map((r) => r.user_id));
}
