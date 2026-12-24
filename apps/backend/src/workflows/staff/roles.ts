import { randomBytes } from "node:crypto";
import type { MedusaContainer } from "@medusajs/framework/types";
import { MedusaError, Modules } from "@medusajs/framework/utils";
import {
  createStep,
  createWorkflow,
  StepResponse,
  transform,
  WorkflowResponse,
} from "@medusajs/framework/workflows-sdk";
import { recordAuditStep, type AuditActor } from "../../lib/audit/record";
import {
  DEVELOPER_ROLE,
  isDeniedForCustomRole,
  isReadableName,
  MATRIX,
  nameTaken,
  OWNER_ROLE,
  type Text,
} from "../../lib/rbac/matrix";
import { withOwnerLock } from "../../lib/rbac/owners";
import { twoFactorStep, type SignIn } from "../../lib/staff/two-factor";
import { STAFF_INVITE_MODULE } from "../../modules/staff-invite";
import type StaffInviteModuleService from "../../modules/staff-invite/service";
import { STAFF_RBAC_MODULE } from "../../modules/staff-rbac";
import type StaffRbacModuleService from "../../modules/staff-rbac/service";

// The shop's own roles (#287): copy a role, choose what the copy may do, delete it, and put a
// default role back to the matrix. The routes let the Owner in only. Every change runs under the
// Owner lock, as giving a role does, so a role is never deleted while someone is getting it, and
// ends with the audit entry: if that cannot be written, the change is undone (fail-closed).

const rbacOf = (container: MedusaContainer) =>
  container.resolve<StaffRbacModuleService>(STAFF_RBAC_MODULE);

const refuse = (message: string) => new MedusaError(MedusaError.Types.INVALID_DATA, message);

/** The role with its permission keys, sorted; 404 for an unknown key. */
async function readRole(container: MedusaContainer, key: string) {
  const [role] = await rbacOf(container).listRoles({ key }, { relations: ["permissions"] });
  if (!role) throw new MedusaError(MedusaError.Types.NOT_FOUND, `Unknown role: ${key}`);
  return {
    id: role.id,
    key: role.key,
    name: role.name as Text,
    description: role.description as Text,
    is_default: role.is_default,
    base_role_key: role.base_role_key,
    mfa_required: role.mfa_required,
    permissions: role.permissions.map((p) => p.permission_key).sort(),
  };
}

async function readCustomRole(container: MedusaContainer, key: string) {
  const role = await readRole(container, key);
  if (role.is_default) {
    throw refuse("A default role cannot be changed or deleted. Duplicate it and change the copy.");
  }
  return role;
}

type DuplicateInput = { key: string; name: Text; actor: AuditActor };

const duplicateStep = createStep(
  "duplicate-staff-role",
  async ({ key, name }: DuplicateInput, { container }) => {
    if (!isReadableName(name.en) || !isReadableName(name.bn)) {
      throw refuse(
        "This name has characters that cannot be used. Type it yourself with ordinary letters or numbers instead of pasting it.",
      );
    }
    const rbac = rbacOf(container);
    const { role, left_out } = await withOwnerLock(container, async () => {
      const source = await readRole(container, key);
      if (source.key === OWNER_ROLE || source.key === DEVELOPER_ROLE) {
        throw refuse("The Owner and Developer roles cannot be duplicated.");
      }
      const names = await rbac.listRoles({}, { select: ["id", "name"], take: null });
      if (
        nameTaken(
          name,
          names.map((r) => r.name),
        )
      ) {
        throw refuse(
          "Another role already has this name, in English or Bangla. Choose a different name.",
        );
      }
      // The default role it goes back to: a copy of a Sales or Warehouse role keeps its location.
      const base = source.is_default ? source.key : (source.base_role_key ?? source.key);
      const from = MATRIX.roles[base]?.name ?? source.name;
      const permissions = source.permissions.filter((k) => !isDeniedForCustomRole(k));
      return {
        role: await rbac.createRoleWithPermissions(
          {
            key: `custom_${randomBytes(5).toString("hex")}`,
            name,
            description: {
              en: `Made by the shop, based on the ${from.en} role.`,
              bn: `দোকানের তৈরি, ${from.bn} রোলের ভিত্তিতে।`,
            },
            is_default: false,
            base_role_key: base,
            mfa_required: source.mfa_required,
          },
          permissions,
        ),
        left_out: source.permissions.filter(isDeniedForCustomRole),
      };
    });
    const created = await readRole(container, role.key);
    return new StepResponse({ role: created, left_out }, created.id);
  },
  async (id, { container }) => {
    if (id) await rbacOf(container).removeRole(id);
  },
);

export const duplicateRoleWorkflow = createWorkflow(
  "duplicate-staff-role",
  (input: DuplicateInput) => {
    const result = duplicateStep(input);
    recordAuditStep(
      transform({ input, result }, ({ input, result }) => ({
        actor: input.actor,
        action: "role.duplicate",
        entity_type: "role",
        entity_id: result.role.key,
        before: { copied_from: input.key },
        after: {
          name: result.role.name,
          permissions: result.role.permissions,
          mfa_required: result.role.mfa_required,
        },
      })),
    );
    return new WorkflowResponse(result);
  },
);

type PermissionsInput = { key: string; permissions: string[]; actor: AuditActor };

const setPermissionsStep = createStep(
  "set-staff-role-permissions",
  async ({ key, permissions, actor }: PermissionsInput, { container }) => {
    const before = await withOwnerLock(container, async () => {
      const role = await readCustomRole(container, key);
      // A write answers with the record it changed, so whoever may change it may view it. The seed
      // (no user) only takes keys away.
      if (
        actor.user_id &&
        !permissions.every((k) => (MATRIX.needs[k] ?? []).every((n) => permissions.includes(n)))
      ) {
        throw refuse(
          "A “View” permission is missing. Switch on “View” as well for everything this role may create or change, then save again.",
        );
      }
      await rbacOf(container).setRolePermissions(role.id, permissions);
      return role;
    });
    return new StepResponse({ before, role: await readRole(container, key) }, before);
  },
  async (before, { container }) => {
    if (!before) return;
    await withOwnerLock(container, () =>
      rbacOf(container).setRolePermissions(before.id, before.permissions),
    );
  },
);

export const setRolePermissionsWorkflow = createWorkflow(
  "set-staff-role-permissions",
  (input: PermissionsInput) => {
    const result = setPermissionsStep(input);
    recordAuditStep(
      transform({ input, result }, ({ input, result }) => ({
        actor: input.actor,
        action: "role.permissions",
        entity_type: "role",
        entity_id: input.key,
        before: { name: result.before.name, permissions: result.before.permissions },
        after: { name: result.role.name, permissions: result.role.permissions },
      })),
    );
    return new WorkflowResponse(transform({ result }, ({ result }) => result.role));
  },
);

type MfaInput = {
  key: string;
  required: boolean;
  signed_in?: SignIn; // of the Owner who asks; none for the server script, which only switches off
  actor: AuditActor;
};

const setMfaStep = createStep(
  "set-staff-role-mfa",
  async ({ key, required, signed_in }: MfaInput, { container }) => {
    const before = await withOwnerLock(container, async () => {
      const role = await readRole(container, key);
      if (required && !process.env.AUTH_MFA_ENCRYPTION_KEY) {
        throw refuse(
          "This cannot be switched on yet: the server is not ready for two-factor authentication. Tell our support.",
        );
      }
      // An Owner whose own code works can always sign in and help the others.
      if (
        required &&
        key === OWNER_ROLE &&
        (!signed_in || (await twoFactorStep(container, signed_in)))
      ) {
        throw refuse(
          "Set up two-factor authentication for yourself first and sign in with a code. Then you can require it for the Owner role.",
        );
      }
      await rbacOf(container).updateRoles({ id: role.id, mfa_required: required });
      return role;
    });
    return new StepResponse({ before, role: await readRole(container, key) }, before);
  },
  async (before, { container }) => {
    if (!before) return;
    await withOwnerLock(container, () =>
      rbacOf(container).updateRoles({ id: before.id, mfa_required: before.mfa_required }),
    );
  },
);

/** Whether everyone with this role must sign in with two-factor authentication (issue 289). */
export const setRoleMfaWorkflow = createWorkflow("set-staff-role-mfa", (input: MfaInput) => {
  const result = setMfaStep(input);
  recordAuditStep(
    transform({ input, result }, ({ input, result }) => ({
      actor: input.actor,
      action: "role.mfa_required",
      entity_type: "role",
      entity_id: input.key,
      before: { name: result.before.name, mfa_required: result.before.mfa_required },
      after: { name: result.role.name, mfa_required: result.role.mfa_required },
    })),
  );
  return new WorkflowResponse(transform({ result }, ({ result }) => result.role));
});

type RoleInput = { key: string; actor: AuditActor };

const resetStep = createStep(
  "reset-staff-role",
  async ({ key }: RoleInput, { container }) => {
    const rbac = rbacOf(container);
    const before = await withOwnerLock(container, async () => {
      const role = await readRole(container, key);
      const def = MATRIX.roles[key];
      if (!role.is_default || !def) {
        throw refuse("Only a default role can be put back to its default.");
      }
      await rbac.upsertDefaultRoles([
        { key, name: def.name, description: def.description, permissions: def.permissions },
      ]);
      return role;
    });
    return new StepResponse({ before, role: await readRole(container, key) }, before);
  },
  async (before, { container }) => {
    if (!before) return;
    await withOwnerLock(container, () =>
      rbacOf(container).upsertDefaultRoles([
        {
          key: before.key,
          name: before.name,
          description: before.description,
          permissions: before.permissions,
        },
      ]),
    );
  },
);

export const resetRoleWorkflow = createWorkflow("reset-staff-role", (input: RoleInput) => {
  const result = resetStep(input);
  recordAuditStep(
    transform({ input, result }, ({ input, result }) => ({
      actor: input.actor,
      action: "role.reset",
      entity_type: "role",
      entity_id: input.key,
      before: { name: result.before.name, permissions: result.before.permissions },
      after: { name: result.role.name, permissions: result.role.permissions },
    })),
  );
  return new WorkflowResponse(transform({ result }, ({ result }) => result.role));
});

const deleteStep = createStep(
  "delete-staff-role",
  async ({ key }: RoleInput, { container }) => {
    const rbac = rbacOf(container);
    const before = await withOwnerLock(container, async () => {
      const role = await readCustomRole(container, key);
      const [user] = await rbac.listUserRoles({ role_id: role.id }, { take: 1 });
      if (user) {
        throw refuse("Someone still has this role. Give them another role first.");
      }
      const waiting = await container
        .resolve<StaffInviteModuleService>(STAFF_INVITE_MODULE)
        .listStaffInviteRoles({ role_key: key, accepted_user_id: null }, { take: null });
      // Cancelled invites are not listed.
      const invites = waiting.length
        ? await container
            .resolve(Modules.USER)
            .listInvites(
              { id: waiting.map((w) => w.invite_id) },
              { select: ["id", "accepted"], take: null },
            )
        : [];
      if (invites.some((i) => !i.accepted)) {
        throw refuse("An invite with this role is still waiting. Cancel the invite first.");
      }
      await rbac.removeRole(role.id);
      return role;
    });
    return new StepResponse(before, before);
  },
  async (before, { container }) => {
    if (!before) return;
    const { permissions, ...role } = before;
    await rbacOf(container).createRoleWithPermissions(role, permissions);
  },
);

export const deleteRoleWorkflow = createWorkflow("delete-staff-role", (input: RoleInput) => {
  const role = deleteStep(input);
  recordAuditStep(
    transform({ input, role }, ({ input, role }) => ({
      actor: input.actor,
      action: "role.delete",
      entity_type: "role",
      entity_id: input.key,
      before: {
        name: role.name,
        permissions: role.permissions,
        mfa_required: role.mfa_required,
      },
    })),
  );
  return new WorkflowResponse(role);
});
