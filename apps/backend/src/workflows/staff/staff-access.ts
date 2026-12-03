import { Modules } from "@medusajs/framework/utils";
import {
  createStep,
  createWorkflow,
  StepResponse,
  WorkflowResponse,
} from "@medusajs/framework/workflows-sdk";
import { DEVELOPER_ROLE, OWNER_ROLE } from "../../lib/rbac/matrix";
import { assertNotLastActiveOwner, withOwnerLock } from "../../lib/rbac/owners";
import { STAFF_RBAC_MODULE } from "../../modules/staff-rbac";
import type StaffRbacModuleService from "../../modules/staff-rbac/service";

// Role and account switches for staff (#282). Changes that could leave the shop without an
// active Owner are refused; the check and the write run under one lock. Audit: #294.

type AssignInput = { user_id: string; role: string };

const assignRoleStep = createStep(
  "assign-staff-role",
  async ({ user_id, role }: AssignInput, { container }) => {
    await container.resolve(Modules.USER).retrieveUser(user_id); // 404 for an unknown user
    const rbac = container.resolve<StaffRbacModuleService>(STAFF_RBAC_MODULE);
    const previous = await withOwnerLock(container, async () => {
      if (role !== OWNER_ROLE) await assertNotLastActiveOwner(container, user_id);
      return rbac.setUserRole(user_id, role);
    });
    // Developer / our support accounts start switched off; the Owner enables them when needed.
    const wasDisabled =
      role === DEVELOPER_ROLE && previous !== DEVELOPER_ROLE
        ? await rbac.setUserDisabled(user_id, true)
        : undefined;
    return new StepResponse(
      { user_id, role, previous_role: previous },
      { user_id, previous, wasDisabled },
    );
  },
  async (undo, { container }) => {
    if (!undo) return;
    const rbac = container.resolve<StaffRbacModuleService>(STAFF_RBAC_MODULE);
    if (undo.previous) await rbac.setUserRole(undo.user_id, undo.previous);
    else {
      const [row] = await rbac.listUserRoles({ user_id: undo.user_id });
      if (row) await rbac.deleteUserRoles(row.id);
    }
    if (undo.wasDisabled !== undefined) await rbac.setUserDisabled(undo.user_id, undo.wasDisabled);
  },
);

export const assignStaffRoleWorkflow = createWorkflow("assign-staff-role", (input: AssignInput) => {
  return new WorkflowResponse(assignRoleStep(input));
});

type DisableInput = { user_id: string; disabled: boolean };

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
    await container
      .resolve<StaffRbacModuleService>(STAFF_RBAC_MODULE)
      .setUserDisabled(undo.user_id, undo.previous);
  },
);

export const setStaffDisabledWorkflow = createWorkflow(
  "set-staff-disabled",
  (input: DisableInput) => new WorkflowResponse(setDisabledStep(input)),
);
