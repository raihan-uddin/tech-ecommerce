import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, MedusaError, Modules } from "@medusajs/framework/utils";
import {
  createStep,
  createWorkflow,
  StepResponse,
  transform,
  when,
  WorkflowResponse,
} from "@medusajs/framework/workflows-sdk";
import { deleteInvitesWorkflow } from "@medusajs/medusa/core-flows";
import {
  recordAudits,
  recordAuditStep,
  type AuditActor,
  type AuditInput,
} from "../../lib/audit/record";
import { locationScopeProblem } from "../../lib/rbac/location-scope";
import {
  accountKey,
  pgOf,
  removeLocks,
  restoreLocks,
  type LockRow,
} from "../../lib/staff/login-lockout";
import { DEVELOPER_ROLE, OWNER_ROLE } from "../../lib/rbac/matrix";
import { assertNotLastActiveOwner, withOwnerLock } from "../../lib/rbac/owners";
import { STAFF_INVITE_MODULE } from "../../modules/staff-invite";
import type StaffInviteModuleService from "../../modules/staff-invite/service";
import { STAFF_RBAC_MODULE } from "../../modules/staff-rbac";
import type StaffRbacModuleService from "../../modules/staff-rbac/service";
import { storedSupport } from "../../modules/staff-rbac/service";

// Role and account switches for staff (#282). Changes that could leave the shop without an
// active Owner are refused; the check and the write run under one lock. Each ends with the
// audit entry (#294): if it cannot be written, the change is compensated (fail-closed).

/** For the activity log: "system" when a script on the server asked for it (src/scripts). */
type Source = AuditInput["source"];

type AssignInput = {
  user_id: string;
  role: string;
  location_id?: string | null;
  actor: AuditActor;
  source?: Source;
};

/**
 * For compensations (run under the Owner lock): false, with a log line, when undoing the change
 * for `userId` would leave the shop without an active Owner. The change is then kept (#659).
 */
async function undoKeepsAnOwner(container: MedusaContainer, userId: string, change: string) {
  try {
    await assertNotLastActiveOwner(container, userId);
    return true;
  } catch {
    container
      .resolve(ContainerRegistrationKeys.LOGGER)
      .warn(
        `[rbac] rollback of ${change} for user=${userId} skipped: it would leave no active Owner`,
      );
    return false;
  }
}

const assignRoleStep = createStep(
  "assign-staff-role",
  async ({ user_id, role, location_id = null }: AssignInput, { container }) => {
    await container.resolve(Modules.USER).retrieveUser(user_id); // 404 for an unknown user
    // Again here, because an invite is accepted days after it was sent: a location must still
    // exist and fit the role (the routes check who may give it). An invite sent before locations
    // existed has none, and is accepted as it was.
    if (location_id) {
      const scope = await locationScopeProblem(
        container,
        { role: null, permissions: ["staff.manage"], disabled: false },
        role,
        location_id,
      );
      if (scope) throw new MedusaError(MedusaError.Types.INVALID_DATA, scope.message);
    }
    const rbac = container.resolve<StaffRbacModuleService>(STAFF_RBAC_MODULE);
    const { previous, previousLocation, wasDisabled } = await withOwnerLock(container, async () => {
      if (role !== OWNER_ROLE) await assertNotLastActiveOwner(container, user_id);
      const [security] = await rbac.listStaffSecurities({ user_id });
      if (storedSupport(security)) {
        throw new MedusaError(
          MedusaError.Types.NOT_ALLOWED,
          "This account has support access now: end it before you change the role.",
        );
      }
      // Developer / our support accounts start switched off; the Owner gives support access when
      // it is needed (issue 291). Switch off first, so no failure can leave an active Developer (#659 P1).
      // This ends the account's sessions (sessions_revoked_at) but is not the offboarding
      // action of #290: invites they sent and their two-factor setup are left as they are.
      const current = await rbac.getAccess(user_id);
      const wasDisabled =
        role === DEVELOPER_ROLE && current.role !== DEVELOPER_ROLE
          ? await rbac.setUserDisabled(user_id, true)
          : undefined;
      try {
        return {
          previous: await rbac.setUserRole(user_id, role, location_id),
          previousLocation: current.location_id,
          wasDisabled,
        };
      } catch (err) {
        if (wasDisabled !== undefined) await rbac.setUserDisabled(user_id, wasDisabled);
        throw err;
      }
    });
    return new StepResponse(
      {
        user_id,
        role,
        location_id,
        previous_role: previous,
        previous_location_id: previousLocation,
        disabled: wasDisabled !== undefined,
      },
      { user_id, role, previous, previousLocation, wasDisabled },
    );
  },
  async (undo, { container }) => {
    if (!undo) return;
    const rbac = container.resolve<StaffRbacModuleService>(STAFF_RBAC_MODULE);
    await withOwnerLock(container, async () => {
      const losesOwner = undo.role === OWNER_ROLE && undo.previous !== OWNER_ROLE;
      if (losesOwner && !(await undoKeepsAnOwner(container, undo.user_id, "role.change"))) {
        return;
      }
      // Role first, then the switch: if restoring the role fails, the account stays off.
      if (undo.previous) {
        await rbac.setUserRole(undo.user_id, undo.previous, undo.previousLocation);
      } else {
        const [row] = await rbac.listUserRoles({ user_id: undo.user_id });
        if (row) await rbac.deleteUserRoles(row.id);
      }
      if (undo.wasDisabled !== undefined) {
        await rbac.setUserDisabled(undo.user_id, undo.wasDisabled);
      }
    });
  },
);

export const assignStaffRoleWorkflow = createWorkflow("assign-staff-role", (input: AssignInput) => {
  const result = assignRoleStep(input);
  recordAuditStep(
    transform({ input, result }, ({ input, result }) => ({
      actor: input.actor,
      source: input.source,
      action: "role.change",
      entity_type: "user",
      entity_id: result.user_id,
      before: {
        role: result.previous_role,
        ...(result.previous_location_id ? { location_id: result.previous_location_id } : {}),
      },
      after: {
        role: result.role,
        ...(result.location_id ? { location_id: result.location_id } : {}),
        ...(result.disabled ? { disabled: true } : {}),
      },
    })),
  );
  return new WorkflowResponse(result);
});

type DisableInput = { user_id: string; disabled: boolean; actor: AuditActor; source?: Source };

const setDisabledStep = createStep(
  "set-staff-disabled",
  async ({ user_id, disabled }: DisableInput, { container }) => {
    await container.resolve(Modules.USER).retrieveUser(user_id);
    const rbac = container.resolve<StaffRbacModuleService>(STAFF_RBAC_MODULE);
    const { previous, wasOff, support } = await withOwnerLock(container, async () => {
      if (disabled) await assertNotLastActiveOwner(container, user_id);
      else if ((await rbac.getAccess(user_id)).role === DEVELOPER_ROLE) {
        throw new MedusaError(
          MedusaError.Types.NOT_ALLOWED,
          "A Developer account is switched on by giving support access, with a reason and an end time.",
        );
      }
      const [security] = await rbac.listStaffSecurities({ user_id });
      const { disabled: wasOff } = await rbac.getAccess(user_id);
      return {
        support: !!storedSupport(security),
        wasOff,
        previous: await rbac.setUserDisabled(user_id, disabled),
      };
    });
    // Undoing a switch-off never gives support access back: a Developer without one stays off.
    return new StepResponse({ user_id, disabled, wasOff, support }, { user_id, previous });
  },
  async (undo, { container }) => {
    if (!undo) return;
    await withOwnerLock(container, async () => {
      if (undo.previous && !(await undoKeepsAnOwner(container, undo.user_id, "user.enable"))) {
        return;
      }
      await container
        .resolve<StaffRbacModuleService>(STAFF_RBAC_MODULE)
        .setUserDisabled(undo.user_id, undo.previous);
    });
  },
);

/** The invites the leaver sent that nobody has accepted yet (#290). None when switching on. */
const sentInvitesStep = createStep(
  "find-sent-staff-invites",
  async ({ user_id, disabled }: DisableInput, { container }) => {
    if (!disabled) return new StepResponse([]);
    const rows = await container
      .resolve<StaffInviteModuleService>(STAFF_INVITE_MODULE)
      .listStaffInviteRoles({ invited_by: user_id, accepted_user_id: null }, { take: null });
    if (!rows.length) return new StepResponse([]);
    // Deleted invites are not listed; accepted ones are left alone.
    const invites = await container
      .resolve(Modules.USER)
      .listInvites(
        { id: rows.map((r) => r.invite_id) },
        { select: ["id", "accepted"], take: null },
      );
    const ids = new Set(invites.filter((i) => !i.accepted).map((i) => i.id));
    return new StepResponse(
      rows
        .filter((r) => ids.has(r.invite_id))
        .map((r) => ({ id: r.invite_id, email: r.email, role: r.role_key })),
    );
  },
);

type Pg = {
  raw(sql: string, bindings: unknown[]): Promise<{ rows: { id: string }[] }>;
  transaction<T>(run: (trx: Pg) => Promise<T>): Promise<T>;
};
// … and any password-reset link not yet used (issue 288): it must not work after a re-enable.
const MFA_TABLES = [
  "auth_mfa_factor",
  "auth_mfa_recovery_code",
  "auth_password_reset_token",
] as const;

/**
 * Removes someone's two-factor setup (#290, issue 289): Medusa's MFA factors and recovery codes of every
 * login of that user. The Auth Module has no delete for them, so the rows are soft-deleted here,
 * as the module itself would. They enrol again afterwards. With `only_if_set_up`, someone without
 * one is refused.
 */
const clearMfaStep = createStep(
  "clear-staff-mfa",
  async (input: { user_id: string; clear: boolean; only_if_set_up?: boolean }, { container }) => {
    const removed: Record<string, string[]> = {};
    if (!input.clear) return new StepResponse({ factors: 0 }, removed);
    const pg = container.resolve(ContainerRegistrationKeys.PG_CONNECTION) as unknown as Pg;
    await pg.transaction(async (trx) => {
      for (const table of MFA_TABLES) {
        const { rows } = await trx.raw(
          `update ${table} set deleted_at = now()
            where deleted_at is null and auth_identity_id in (
              select id from auth_identity
               where app_metadata->>'user_id' = ? and deleted_at is null)
            returning id`,
          [input.user_id],
        );
        removed[table] = rows.map((r) => r.id);
      }
      if (input.only_if_set_up && !removed.auth_mfa_factor!.length) {
        throw new MedusaError(
          MedusaError.Types.INVALID_DATA,
          "This person has not set up two-factor authentication.",
        );
      }
    });
    return new StepResponse({ factors: removed.auth_mfa_factor!.length }, removed);
  },
  async (removed, { container }) => {
    const pg = container.resolve(ContainerRegistrationKeys.PG_CONNECTION) as unknown as Pg;
    for (const table of MFA_TABLES) {
      const ids = removed?.[table] ?? [];
      if (ids.length) {
        await pg.raw(`update ${table} set deleted_at = null where id = any(?)`, [ids]);
      }
    }
  },
);

/** Last step: all entries in one write; if it fails, the steps before it are compensated. */
const recordAuditsStep = createStep(
  "record-staff-offboarding-audits",
  async (input: { actor: AuditActor; entries: Omit<AuditInput, "actor">[] }, { container }) => {
    await recordAudits(container, input.actor, input.entries);
  },
);

export const setStaffDisabledWorkflow = createWorkflow(
  "set-staff-disabled",
  (input: DisableInput) => {
    const result = setDisabledStep(input);
    // Offboarding (#290): the invites they sent and their two-factor setup go too.
    const invites = sentInvitesStep(input);
    when({ invites }, ({ invites }) => invites.length > 0).then(() => {
      deleteInvitesWorkflow.runAsStep({
        input: transform({ invites }, ({ invites }) => ({ ids: invites.map((i) => i.id) })),
      });
    });
    const mfa = clearMfaStep(
      transform({ input }, ({ input }) => ({ user_id: input.user_id, clear: input.disabled })),
    );
    recordAuditsStep(
      transform({ input, result, invites, mfa }, ({ input, result, invites, mfa }) => ({
        actor: input.actor,
        entries: [
          {
            action: result.disabled ? "user.disable" : "user.enable",
            entity_type: "user",
            entity_id: result.user_id,
            before: { disabled: result.wasOff },
            after: { disabled: result.disabled },
          },
          ...(result.support
            ? [
                {
                  action: "breakglass.end",
                  entity_type: "user",
                  entity_id: result.user_id,
                  after: { ended: "account_off" },
                },
              ]
            : []),
          // Never the invite's token, an MFA secret or a recovery code: ids and a count only.
          ...invites.map((invite) => ({
            action: "staff.invite.revoke",
            entity_type: "invite",
            entity_id: invite.id,
            before: { email: invite.email, role: invite.role },
            after: { reason: "inviter_disabled", invited_by: result.user_id },
          })),
          ...(mfa.factors > 0
            ? [
                {
                  action: "user.mfa_reset",
                  entity_type: "user",
                  entity_id: result.user_id,
                  before: { factors: mfa.factors },
                  after: { factors: 0, reason: "disabled" },
                },
              ]
            : []),
        ].map((entry) => ({ ...entry, source: input.source })),
      })),
    );
    return new WorkflowResponse(result);
  },
);

type MfaResetInput = { user_id: string; actor: AuditActor };

/** After the setup is gone, so no session made without a code stays. Not undone: they sign in again. */
const endSessionsStep = createStep(
  "end-staff-sessions",
  async ({ user_id }: MfaResetInput, { container }) => {
    await container.resolve<StaffRbacModuleService>(STAFF_RBAC_MODULE).revokeSessions(user_id);
  },
);

/** Lost phone, no recovery codes left (issue 289): the setup goes, and every session ends. */
export const resetStaffMfaWorkflow = createWorkflow("reset-staff-mfa", (input: MfaResetInput) => {
  const mfa = clearMfaStep(
    transform({ input }, ({ input }) => ({
      user_id: input.user_id,
      clear: true,
      only_if_set_up: true,
    })),
  );
  endSessionsStep(input);
  recordAuditStep(
    transform({ input, mfa }, ({ input, mfa }) => ({
      actor: input.actor,
      action: "user.mfa_reset",
      entity_type: "user",
      entity_id: input.user_id,
      before: { factors: mfa.factors },
      after: { factors: 0, reason: "reset" },
    })),
  );
  return new WorkflowResponse(mfa);
});

type UnlockInput = { user_id: string; actor: AuditActor };

/** Removes every failed sign-in count and lock of the account (issue 288). */
const unlockStep = createStep(
  "unlock-staff-login",
  async ({ user_id }: UnlockInput, { container }) => {
    const user = await container.resolve(Modules.USER).retrieveUser(user_id, { select: ["email"] });
    const account = accountKey(user.email);
    const rows = await removeLocks(pgOf(container), account);
    const ends = rows.flatMap((r) => (r.locked_until ? [new Date(r.locked_until).getTime()] : []));
    return new StepResponse(
      {
        user_id,
        locked_until: ends.length ? new Date(Math.max(...ends)).toISOString() : null,
        networks: rows.filter((r) => r.network !== "*" && r.locked_until).length,
        everywhere: rows.some((r) => r.network === "*" && r.locked_until),
      },
      { account, rows },
    );
  },
  async (undo: { account: string; rows: LockRow[] } | undefined, { container }) => {
    if (undo) await restoreLocks(pgOf(container), undo.account, undo.rows);
  },
);

/** Owner unlock of a staff sign-in, audited as `user.unlock`; undone if it cannot be recorded. */
export const unlockStaffLoginWorkflow = createWorkflow(
  "unlock-staff-login",
  (input: UnlockInput) => {
    const result = unlockStep(input);
    recordAuditStep(
      transform({ input, result }, ({ input, result }) => ({
        actor: input.actor,
        action: "user.unlock",
        entity_type: "user",
        entity_id: result.user_id,
        before: {
          locked_until: result.locked_until,
          networks: result.networks,
          everywhere: result.everywhere,
        },
        after: { locked_until: null },
      })),
    );
    return new WorkflowResponse(result);
  },
);
