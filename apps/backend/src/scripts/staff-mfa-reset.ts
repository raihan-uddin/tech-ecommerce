import type { ExecArgs } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { setRoleMfaWorkflow } from "../workflows/staff/roles";
import { resetStaffMfaWorkflow } from "../workflows/staff/staff-access";

/**
 * `medusa exec ./src/scripts/staff-mfa-reset.ts <email>` or `… role:<key>` (issue 289)
 *
 * The way back when no Owner can sign in any more: removes one person's two-factor setup and signs
 * them out everywhere, or stops requiring it for a role (after a lost AUTH_MFA_ENCRYPTION_KEY).
 * In the activity log like the same change in the admin. Steps: docs/runbooks/admin-access.md.
 */
export default async function staffMfaReset({ container, args }: ExecArgs) {
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER);
  const actor = { user_id: null, role: null };
  const [target] = args;
  if (!target) throw new Error("Give an email address, or role:<key>");
  if (target.startsWith("role:")) {
    const key = target.slice("role:".length);
    await setRoleMfaWorkflow(container).run({
      input: { key, required: false, actor },
    });
    logger.info(`The role ${key} no longer requires two-factor authentication`);
    return;
  }
  const users = await container.resolve(Modules.USER).listUsers({}, { select: ["id", "email"] });
  const user = users.find((u) => u.email.toLowerCase() === target.trim().toLowerCase());
  if (!user) throw new Error("No staff account has this email address");
  await resetStaffMfaWorkflow(container).run({ input: { user_id: user.id, actor } });
  logger.info(`Removed the two-factor setup of user ${user.id}`);
}
