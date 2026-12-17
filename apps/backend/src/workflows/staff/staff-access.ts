import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, MedusaError, Modules } from "@medusajs/framework/utils";
import {
  createStep,
  createWorkflow,
  StepResponse,
  transform,
  WorkflowResponse,
} from "@medusajs/framework/workflows-sdk";
import { recordAuditStep, type AuditActor } from "../../lib/audit/record";
import { locationScopeProblem } from "../../lib/rbac/location-scope";
import { DEVELOPER_ROLE, OWNER_ROLE } from "../../lib/rbac/matrix";
import { assertNotLastActiveOwner, withOwnerLock } from "../../lib/rbac/owners";
import { STAFF_RBAC_MODULE } from "../../modules/staff-rbac";
import type StaffRbacModuleService from "../../modules/staff-rbac/service";

// Role and account switches for staff (#282). Changes that could leave the shop without an
// active Owner are refused; the check and the write run under one lock. Each ends with the
// audit entry (#294): if it cannot be written, the change is compensated (fail-closed).

type AssignInput = {
  user_id: string;
  role: string;
  location_id?: string | null;
  actor: AuditActor;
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
      // Developer / our support accounts start switched off; the Owner enables them when
      // needed. Switch off first, so no failure can leave an active Developer (#659 P1).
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

type DisableInput = { user_id: string; disabled: boolean; actor: AuditActor };

const setDisabledStep = createStep(
  "set-staff-disabled",
  async ({ user_id, disabled }: DisableInput, { container }) => {
    await container.resolve(Modules.USER).retrieveUser(user_id);
    const rbac = container.resolve<StaffRbacModuleService>(STAFF_RBAC_MODULE);
    const previous = await withOwnerLock(container, async () => {
      if (disabled) await assertNotLastActiveOwner(container, user_id);
      return rbac.setUserDisabled(user_id, disabled);
    });
    return new StepResponse({ user_id, disabled, previous }, { user_id, previous });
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

export const setStaffDisabledWorkflow = createWorkflow(
  "set-staff-disabled",
  (input: DisableInput) => {
    const result = setDisabledStep(input);
    recordAuditStep(
      transform({ input, result }, ({ input, result }) => ({
        actor: input.actor,
        action: result.disabled ? "user.disable" : "user.enable",
        entity_type: "user",
        entity_id: result.user_id,
        before: { disabled: result.previous },
        after: { disabled: result.disabled },
      })),
    );
    return new WorkflowResponse(result);
  },
);
