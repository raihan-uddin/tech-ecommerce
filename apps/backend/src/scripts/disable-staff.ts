import type { ExecArgs } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { activeOwnerIds, assertNotLastActiveOwner } from "../lib/rbac/owners";
import { syncAccessGroup } from "../lib/staff/cf-access";
import { tellOwners } from "../lib/staff/owner-notice-email";
import { STAFF_RBAC_MODULE } from "../modules/staff-rbac";
import type StaffRbacModuleService from "../modules/staff-rbac/service";
import { setStaffDisabledWorkflow } from "../workflows/staff/staff-access";

/**
 * `medusa exec ./src/scripts/disable-staff.ts <email> [apply]` (issue 2041)
 *
 * Switches one staff account off, from the server, with the admin's own switch-off (Roles & staff):
 * its sessions end, its two-factor setup and its waiting invites go, and the last active Owner is
 * refused. A dry run unless `apply` is given. The email must be typed exactly as the account has
 * it. The activity log records it with the source "system" and no person, and the other active
 * Owners get an email. When to use it: docs/runbooks/admin-access.md.
 */
export default async function disableStaff({ container, args }: ExecArgs) {
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER);
  const [email, mode, ...rest] = args;
  if (!email || rest.length || (mode !== undefined && mode !== "apply")) {
    throw new Error("Usage: disable-staff <email> [apply]");
  }

  const users = container.resolve(Modules.USER);
  const [user] = await users.listUsers({ email }, { select: ["id", "email"], take: 1 });
  if (!user) {
    throw new Error(`Refused: no staff account has exactly this email address: ${email}`);
  }
  const { role, disabled } = await container
    .resolve<StaffRbacModuleService>(STAFF_RBAC_MODULE)
    .getAccess(user.id);
  if (disabled) throw new Error(`Refused: the account ${email} is switched off already.`);
  // The switch-off itself checks this again, under the Owner lock.
  await assertNotLastActiveOwner(container, user.id);

  const ownerIds = (await activeOwnerIds(container)).filter((id) => id !== user.id);
  const owners = ownerIds.length
    ? await users.listUsers({ id: ownerIds }, { select: ["email"], take: null })
    : [];
  logger.info(`Account: ${email}, role: ${role ?? "none"}`);
  logger.info(`Active Owners after this: ${owners.map((o) => o.email).join(", ") || "none"}`);
  if (mode !== "apply") {
    logger.info(`[dry run] ${email} would be switched off. Nothing written: run again with apply.`);
    return;
  }

  await setStaffDisabledWorkflow(container).run({
    input: {
      user_id: user.id,
      disabled: true,
      actor: { user_id: null, role: null },
      source: "system",
    },
  });
  logger.info(`${email} is switched off and signed out everywhere.`);
  // As after the admin's switch-off, but waited for: the process ends with this script. It throws
  // when the saved Cloudflare settings cannot be read; the Owners are told all the same.
  if ((await syncAccessGroup(container).catch(() => "failed")) === "failed") {
    logger.warn("The Cloudflare Access staff group was not updated. Remove the address by hand.");
  }
  await tellOwners(
    container,
    owners.map((o) => o.email),
    "account-off",
    email,
  );
}
