import type { ExecArgs } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { activeOwnerIds } from "../lib/rbac/owners";
import { OWNER_ROLE } from "../lib/rbac/matrix";
import { sendOwnerAddedEmails } from "../lib/staff/owner-added-email";
import { STAFF_RBAC_MODULE } from "../modules/staff-rbac";
import type StaffRbacModuleService from "../modules/staff-rbac/service";
import { assignStaffRoleWorkflow } from "../workflows/staff/staff-access";

/**
 * `medusa exec ./src/scripts/grant-owner.ts <email> [apply]`
 *
 * Gives an existing staff account the Owner role, from the server: for a shop whose Owner cannot
 * sign in any more. A dry run unless `apply` is given. The email must be typed exactly as the
 * account has it. The activity log records the change with the source "system" and no person, and
 * every Owner there was before gets an email. Steps, and how to make sure who asks:
 * docs/runbooks/admin-access.md "The Owner cannot sign in any more".
 */
export default async function grantOwner({ container, args }: ExecArgs) {
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER);
  const [email, mode, ...rest] = args;
  if (!email || rest.length || (mode !== undefined && mode !== "apply")) {
    throw new Error("Usage: grant-owner <email> [apply]");
  }

  const users = container.resolve(Modules.USER);
  const [user] = await users.listUsers({ email }, { select: ["id", "email"], take: 1 });
  if (!user) {
    throw new Error(`Refused: no staff account has exactly this email address: ${email}`);
  }
  const { role, disabled } = await container
    .resolve<StaffRbacModuleService>(STAFF_RBAC_MODULE)
    .getAccess(user.id);
  if (disabled) throw new Error(`Refused: the account ${email} is switched off.`);
  if (role === OWNER_ROLE) throw new Error(`Refused: ${email} is already an Owner.`);

  const ownerIds = await activeOwnerIds(container);
  const owners = ownerIds.length
    ? await users.listUsers({ id: ownerIds }, { select: ["email"], take: null })
    : [];
  logger.info(`Active Owners now: ${owners.map((o) => o.email).join(", ") || "none"}`);
  logger.info(`Account: ${email}, role: ${role ?? "none"}`);
  if (mode !== "apply") {
    logger.info(`[dry run] ${email} would become an Owner. Nothing written: run again with apply.`);
    return;
  }

  await assignStaffRoleWorkflow(container).run({
    input: {
      user_id: user.id,
      role: OWNER_ROLE,
      actor: { user_id: null, role: null },
      source: "system",
    },
  });
  logger.info(`${email} is an Owner now.`);

  // The role is given: a failed email is reported, never thrown.
  const told = await sendOwnerAddedEmails(
    container,
    owners.map((o) => o.email),
    email,
  );
  for (const { to, problem } of told) {
    if (problem) logger.warn(`NOT told by email: ${to} (${problem}). Tell them yourself.`);
    else logger.info(`Told by email: ${to}`);
  }
}
