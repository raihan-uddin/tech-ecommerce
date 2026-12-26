import { MedusaError } from "@medusajs/framework/utils";
import {
  createStep,
  createWorkflow,
  StepResponse,
  transform,
  WorkflowResponse,
} from "@medusajs/framework/workflows-sdk";
import { createInvitesWorkflow } from "@medusajs/medusa/core-flows";
import { recordAuditStep, type AuditActor } from "../../lib/audit/record";
import { withOwnerLock } from "../../lib/rbac/owners";
import { staffUsersOf } from "../../lib/staff/login-lockout";
import { STAFF_INVITE_MODULE } from "../../modules/staff-invite";
import type StaffInviteModuleService from "../../modules/staff-invite/service";
import { STAFF_RBAC_MODULE } from "../../modules/staff-rbac";
import type StaffRbacModuleService from "../../modules/staff-rbac/service";

// Staff invite with a role (#286). Core Medusa creates the invite (and emits invite.created for
// the invite email); we keep the role server-side and give it when the invite is accepted
// (subscribers/staff-invite-accepted.ts). The route has already checked the inviter's rights.

type Input = { email: string; role: string; location_id?: string | null; actor: AuditActor };

const checkNotStaffStep = createStep(
  "check-invite-email",
  async ({ email }: Input, { container }) => {
    if ((await staffUsersOf(container, email)).length) {
      throw new MedusaError(
        MedusaError.Types.INVALID_DATA,
        "This email already has a staff account.",
      );
    }
  },
);

const recordRoleStep = createStep(
  "record-invite-role",
  async (
    input: {
      invite_id: string;
      email: string;
      role: string;
      location_id: string | null;
      actor: AuditActor;
    },
    { container },
  ) => {
    // Under the lock that deleting a role takes (#287): the role still exists here.
    const row = await withOwnerLock(container, async () => {
      const [role] = await container
        .resolve<StaffRbacModuleService>(STAFF_RBAC_MODULE)
        .listRoles({ key: input.role }, { take: 1 });
      if (!role) {
        throw new MedusaError(MedusaError.Types.INVALID_DATA, `Unknown role: ${input.role}`);
      }
      return container
        .resolve<StaffInviteModuleService>(STAFF_INVITE_MODULE)
        .createStaffInviteRoles({
          invite_id: input.invite_id,
          email: input.email,
          role_key: input.role,
          location_id: input.location_id,
          invited_by: input.actor.user_id,
          invited_by_role: input.actor.role,
        });
    });
    return new StepResponse(row, row.id);
  },
  async (id, { container }) => {
    if (id) {
      await container
        .resolve<StaffInviteModuleService>(STAFF_INVITE_MODULE)
        .deleteStaffInviteRoles(id);
    }
  },
);

export const createStaffInviteWorkflow = createWorkflow("create-staff-invite", (input: Input) => {
  checkNotStaffStep(input);
  const invites = createInvitesWorkflow.runAsStep({
    input: transform({ input }, ({ input }) => ({ invites: [{ email: input.email }] })),
  });
  const invite = transform({ invites }, ({ invites }) => invites[0]!);
  recordRoleStep(
    transform({ input, invite }, ({ input, invite }) => ({
      invite_id: invite.id,
      email: input.email,
      role: input.role,
      location_id: input.location_id ?? null,
      actor: input.actor,
    })),
  );
  recordAuditStep(
    transform({ input, invite }, ({ input, invite }) => ({
      actor: input.actor,
      action: "staff.invite",
      entity_type: "invite",
      entity_id: invite.id,
      after: {
        email: input.email,
        role: input.role,
        ...(input.location_id ? { location_id: input.location_id } : {}),
      },
    })),
  );
  return new WorkflowResponse(
    transform({ input, invite }, ({ input, invite }) => ({
      id: invite.id,
      email: invite.email,
      role: input.role,
      location_id: input.location_id ?? null,
      expires_at: invite.expires_at,
      accepted: invite.accepted,
    })),
  );
});
