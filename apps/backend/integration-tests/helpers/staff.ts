import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, generateJwtToken, Modules } from "@medusajs/framework/utils";
import { STAFF_RBAC_MODULE } from "../../src/modules/staff-rbac";
import type StaffRbacModuleService from "../../src/modules/staff-rbac/service";
import { pgOf } from "../../src/lib/staff/login-lockout";
import { staffClock } from "../../src/lib/staff/login-settings";
import { startSession } from "../../src/lib/staff/sessions";
import { DEVELOPER_ROLE } from "../../src/lib/rbac/matrix";

let n = 0;

/**
 * A Medusa admin user (optionally with a role) and bearer headers for the admin API. A Developer
 * gets a day of support access (issue 291), without which the account is off, with these `extras`.
 */
export async function staffUser(container: MedusaContainer, role?: string, extras: string[] = []) {
  const user = await container
    .resolve(Modules.USER)
    .createUsers({ email: `staff${++n}-${role ?? "none"}@example.test` });
  if (role) {
    const rbac = container.resolve<StaffRbacModuleService>(STAFF_RBAC_MODULE);
    await rbac.setUserRole(user.id, role);
    if (role === DEVELOPER_ROLE) {
      // Written directly: startSupport() would refuse the login made below in the same second.
      await rbac.createStaffSecurities({
        user_id: user.id,
        disabled: true, // always, while support access is stored
        support_started_at: new Date(staffClock.now()),
        support_ends_at: new Date(staffClock.now() + 24 * 3600_000),
        support_reason: "Made for a test",
        support_granted_by: "user_owner",
        support_extras: extras,
      });
    }
  }
  return { user, headers: await staffHeaders(container, user.id) };
}

/** Bearer headers for a user, issued now (a new sign-in, with its session: issue 288). */
export async function staffHeaders(container: MedusaContainer, userId: string) {
  const sid = await startSession(pgOf(container), userId, staffClock.now());
  const { jwtSecret } = container.resolve(ContainerRegistrationKeys.CONFIG_MODULE).projectConfig
    .http as { jwtSecret: string };
  const token = generateJwtToken(
    {
      actor_id: userId,
      actor_type: "user",
      auth_identity_id: "",
      app_metadata: { user_id: userId },
      sid,
      iat: Math.floor(staffClock.now() / 1000),
    },
    { secret: jwtSecret, expiresIn: "1h" },
  );
  return { authorization: `Bearer ${token}` };
}
