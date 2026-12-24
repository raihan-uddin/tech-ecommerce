import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, generateJwtToken, Modules } from "@medusajs/framework/utils";
import { STAFF_RBAC_MODULE } from "../../src/modules/staff-rbac";
import type StaffRbacModuleService from "../../src/modules/staff-rbac/service";
import { pgOf } from "../../src/lib/staff/login-lockout";
import { staffClock } from "../../src/lib/staff/login-settings";
import { startSession } from "../../src/lib/staff/sessions";

let n = 0;

/** A Medusa admin user (optionally with a role) and bearer headers for the admin API. */
export async function staffUser(container: MedusaContainer, role?: string) {
  const user = await container
    .resolve(Modules.USER)
    .createUsers({ email: `staff${++n}-${role ?? "none"}@example.test` });
  if (role) {
    await container.resolve<StaffRbacModuleService>(STAFF_RBAC_MODULE).setUserRole(user.id, role);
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
