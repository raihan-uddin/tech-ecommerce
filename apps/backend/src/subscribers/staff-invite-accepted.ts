import type { SubscriberArgs, SubscriberConfig } from "@medusajs/framework";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { STAFF_INVITE_MODULE } from "../modules/staff-invite";
import type StaffInviteModuleService from "../modules/staff-invite/service";
import { assignStaffRoleWorkflow } from "../workflows/staff/staff-access";

/**
 * An invite was accepted: give the new user the role recorded when the invite was sent (#286).
 * Only our own server-side record counts. Invites sent another way (core POST /admin/invites)
 * leave the user without a role, which the guard treats as "no access" until the Owner assigns
 * one. The new user's email is the invite's email (middlewares.ts drops any other on accept).
 */
export default async function staffInviteAccepted({
  event,
  container,
}: SubscriberArgs<{ id: string }>) {
  const invites = container.resolve<StaffInviteModuleService>(STAFF_INVITE_MODULE);
  const [record] = await invites.listStaffInviteRoles({ invite_id: event.data.id });
  if (!record || record.accepted_user_id) return;

  const [user] = await container
    .resolve(Modules.USER)
    .listUsers({ email: record.email }, { take: 1 });
  if (!user) {
    container
      .resolve(ContainerRegistrationKeys.LOGGER)
      .warn(
        `[staff-invite] accepted invite ${record.invite_id} has no matching user; no role given`,
      );
    return;
  }
  await assignStaffRoleWorkflow(container).run({
    input: {
      user_id: user.id,
      role: record.role_key,
      location_id: record.location_id ?? null,
      actor: { user_id: record.invited_by, role: record.invited_by_role },
    },
  });
  await invites.updateStaffInviteRoles({ id: record.id, accepted_user_id: user.id });
}

export const config: SubscriberConfig = { event: "invite.accepted" };
