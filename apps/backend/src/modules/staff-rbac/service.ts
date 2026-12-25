import type { Context } from "@medusajs/framework/types";
import {
  InjectTransactionManager,
  MedusaContext,
  MedusaError,
  MedusaService,
} from "@medusajs/framework/utils";
import { countingKeys, DEVELOPER_ROLE, SUPPORT_EXTRAS } from "../../lib/rbac/matrix";
import { staffClock } from "../../lib/staff/login-settings";
import { signInLogBeforeStop } from "../../lib/staff/sign-in-log";
import {
  Role,
  RolePermission,
  StaffLoginLock,
  StaffPasswordHistory,
  StaffSecurity,
  StaffSession,
  StaffSignInLog,
  UserRole,
} from "./models/rbac";

export type StaffAccess = {
  role: string | null; // role key; null = no role yet (denied everything)
  permissions: string[];
  disabled: boolean;
  sessions_revoked_at?: Date | null; // sessions and tokens issued before it are refused (#290)
  location_id?: string | null; // showroom / warehouse scope for location-scoped roles (#752)
  mfa_required?: boolean; // the role must sign in with two-factor authentication (issue 289)
  support_ends_at?: Date | null; // end of the running support access of a Developer (#291)
};

/** One support access given to a Developer account (issue 291). */
export type SupportAccess = {
  started_at: Date;
  ends_at: Date;
  reason: string;
  granted_by: string;
  extras: string[];
};

type SupportColumns = {
  support_started_at: Date | null;
  support_ends_at: Date | null;
  support_reason: string | null;
  support_granted_by: string | null;
  support_extras: string[] | null;
};

const NO_SUPPORT: SupportColumns = {
  support_started_at: null,
  support_ends_at: null,
  support_reason: null,
  support_granted_by: null,
  support_extras: null,
};

/** The support access stored on a `staff_security` row (it may have run out), or null. */
export function storedSupport(row: Partial<SupportColumns> | undefined): SupportAccess | null {
  if (!row?.support_ends_at) return null;
  return {
    started_at: row.support_started_at!,
    ends_at: row.support_ends_at,
    reason: row.support_reason!,
    granted_by: row.support_granted_by!,
    extras: (row.support_extras ?? []).filter((k) =>
      (SUPPORT_EXTRAS as readonly string[]).includes(k),
    ),
  };
}

/** The stored support access while it has not run out, else null. */
export function runningSupport(row: Partial<SupportColumns> | undefined): SupportAccess | null {
  const support = storedSupport(row);
  return support && support.ends_at.getTime() > staffClock.now() ? support : null;
}

/**
 * Whether an account is off. The only reader of the `disabled` switch for that question: it stays
 * true during support access (a check constraint), so a release that does not know support access
 * keeps the account off. Without `role`, for places that hold the row only: support access is
 * stored for Developer accounts only.
 */
export function accountOff(
  row: (Partial<SupportColumns> & { disabled?: boolean }) | undefined,
  role?: string | null,
): boolean {
  if (runningSupport(row)) return role !== undefined && role !== DEVELOPER_ROLE;
  return role === DEVELOPER_ROLE || !!row?.disabled;
}

export type DefaultRoleInput = {
  key: string;
  name: Record<string, string>;
  description: Record<string, string>;
  permissions: string[];
};

/** {en, bn} texts are equal (jsonb does not keep key order, so no JSON string compare). */
function sameText(a: unknown, b: Record<string, string>): boolean {
  const x = (a ?? {}) as Record<string, unknown>;
  return Object.keys({ ...x, ...b }).every((k) => x[k] === b[k]);
}

/**
 * The revoke time for sessions ended at `now`: the start of the next second. A token's issue time
 * is in whole seconds, so this refuses every token issued in the second of the revoke as well
 * (security review of PR 1610, B1). A sign-in in the rest of that second is refused once.
 */
export function sessionsRevokedStamp(now = Date.now()): Date {
  return new Date((Math.floor(now / 1000) + 1) * 1000);
}

class StaffRbacModuleService extends MedusaService({
  Role,
  RolePermission,
  UserRole,
  StaffSecurity,
  StaffLoginLock,
  StaffPasswordHistory,
  StaffSession,
  StaffSignInLog,
}) {
  __hooks = {
    /** A normal stop (deploy, restart): the sign-in log is written first (issue 288). */
    onApplicationPrepareShutdown: () => signInLogBeforeStop(),
  };

  /**
   * The user's role, its permission keys and whether the account is disabled. A Developer account
   * without a running support access counts as disabled whatever the switch says, so the end time
   * holds on every request; the extras of a running one are added to its keys (issue 291).
   */
  async getAccess(userId: string): Promise<StaffAccess> {
    const [[userRole], [security]] = await Promise.all([
      this.listUserRoles({ user_id: userId }, { relations: ["role", "role.permissions"] }),
      this.listStaffSecurities({ user_id: userId }),
    ]);
    const role = userRole?.role.key ?? null;
    const support = role === DEVELOPER_ROLE ? runningSupport(security) : null;
    const stored = userRole
      ? countingKeys(
          userRole.role,
          userRole.role.permissions.map((p) => p.permission_key),
        )
      : [];
    // A shop installed before issue 291 still has some extras in its stored Developer role: they
    // count only when the Owner gave them.
    const extras: readonly string[] = SUPPORT_EXTRAS;
    const own = role === DEVELOPER_ROLE ? stored.filter((key) => !extras.includes(key)) : stored;
    return {
      role,
      permissions: [...new Set([...own, ...(support?.extras ?? [])])],
      disabled: accountOff(security, role),
      sessions_revoked_at: security?.sessions_revoked_at ?? null,
      location_id: userRole?.location_id ?? null,
      mfa_required: userRole?.role.mfa_required ?? false,
      support_ends_at: support?.ends_at ?? null,
    };
  }

  /**
   * Creates or updates the default roles to `roles` (names, descriptions and exact permission
   * sets). Custom roles (is_default false) are never touched. Idempotent.
   */
  @InjectTransactionManager()
  async upsertDefaultRoles(
    roles: DefaultRoleInput[],
    @MedusaContext() sharedContext: Context = {},
  ): Promise<{ created: string[]; updated: string[] }> {
    const existing = await this.listRoles(
      { key: roles.map((r) => r.key) },
      { relations: ["permissions"] },
      sharedContext,
    );
    const created: string[] = [];
    const updated: string[] = [];
    for (const def of roles) {
      let role = existing.find((r) => r.key === def.key);
      if (role && !role.is_default) continue; // a custom role that took a default key: leave it
      if (!role) {
        role = {
          ...(await this.createRoles({ ...def, is_default: true }, sharedContext)),
          permissions: [],
        };
        created.push(def.key);
      } else if (!sameText(role.name, def.name) || !sameText(role.description, def.description)) {
        await this.updateRoles(
          { id: role.id, name: def.name, description: def.description },
          sharedContext,
        );
        updated.push(def.key);
      }
      const have = new Set(role.permissions.map((p) => p.permission_key));
      const want = new Set(def.permissions);
      const remove = role.permissions.filter((p) => !want.has(p.permission_key));
      const add = def.permissions.filter((k) => !have.has(k));
      if (remove.length)
        await this.deleteRolePermissions(
          remove.map((p) => p.id),
          sharedContext,
        );
      if (add.length) {
        await this.createRolePermissions(
          add.map((permission_key) => ({ role_id: role.id, permission_key })),
          sharedContext,
        );
      }
      if (
        (remove.length || add.length) &&
        !created.includes(def.key) &&
        !updated.includes(def.key)
      ) {
        updated.push(def.key);
      }
    }
    return { created, updated };
  }

  /** Creates a role with its permission keys. */
  @InjectTransactionManager()
  async createRoleWithPermissions(
    role: Omit<DefaultRoleInput, "permissions"> & {
      id?: string;
      is_default: boolean;
      base_role_key: string | null;
      mfa_required?: boolean;
    },
    permissions: string[],
    @MedusaContext() sharedContext: Context = {},
  ) {
    const created = await this.createRoles(role, sharedContext);
    await this.setRolePermissions(created.id, permissions, sharedContext);
    return created;
  }

  /** Brings a role's permission keys to exactly `permissions`. */
  @InjectTransactionManager()
  async setRolePermissions(
    roleId: string,
    permissions: string[],
    @MedusaContext() sharedContext: Context = {},
  ): Promise<void> {
    const rows = await this.listRolePermissions({ role_id: roleId }, { take: null }, sharedContext);
    const want = new Set(permissions);
    const remove = rows.filter((p) => !want.has(p.permission_key)).map((p) => p.id);
    for (const row of rows) want.delete(row.permission_key);
    if (remove.length) await this.deleteRolePermissions(remove, sharedContext);
    if (want.size) {
      await this.createRolePermissions(
        [...want].map((permission_key) => ({ role_id: roleId, permission_key })),
        sharedContext,
      );
    }
  }

  /** Deletes a role and its permission keys. The caller checks that nobody has it. */
  @InjectTransactionManager()
  async removeRole(roleId: string, @MedusaContext() sharedContext: Context = {}): Promise<void> {
    await this.setRolePermissions(roleId, [], sharedContext);
    await this.deleteRoles(roleId, sharedContext);
  }

  /** Sets the user's one role (and optional location scope). Returns the previous role key. */
  @InjectTransactionManager()
  async setUserRole(
    userId: string,
    roleKey: string,
    locationId: string | null = null,
    @MedusaContext() sharedContext: Context = {},
  ): Promise<string | null> {
    const [role] = await this.listRoles({ key: roleKey }, {}, sharedContext);
    if (!role) throw new MedusaError(MedusaError.Types.INVALID_DATA, `Unknown role: ${roleKey}`);
    const [current] = await this.listUserRoles(
      { user_id: userId },
      { relations: ["role"] },
      sharedContext,
    );
    if (current) {
      await this.updateUserRoles(
        { id: current.id, role_id: role.id, location_id: locationId },
        sharedContext,
      );
    } else {
      await this.createUserRoles(
        { user_id: userId, role_id: role.id, location_id: locationId },
        sharedContext,
      );
    }
    return current?.role.key ?? null;
  }

  /**
   * Disables or enables a staff account. Returns the previous value. Disabling ends every
   * session and token the account has (#290), and so does enabling it again (issue 1636).
   * Disabling also ends a support access (issue 291).
   */
  @InjectTransactionManager()
  async setUserDisabled(
    userId: string,
    disabled: boolean,
    @MedusaContext() sharedContext: Context = {},
  ): Promise<boolean> {
    const [current] = await this.listStaffSecurities({ user_id: userId }, {}, sharedContext);
    // Also when an account that was off is switched on (issue 1636): a login made while it was
    // off dies. Enabling an account that is already on changes nothing.
    const change = {
      disabled,
      ...(disabled || current?.disabled ? { sessions_revoked_at: sessionsRevokedStamp() } : {}),
      ...(disabled ? NO_SUPPORT : {}),
    };
    if (current) {
      await this.updateStaffSecurities({ id: current.id, ...change }, sharedContext);
    } else {
      await this.createStaffSecurities({ user_id: userId, ...change }, sharedContext);
    }
    if (change.sessions_revoked_at) await this.endStaffSessions(userId, sharedContext);
    return current?.disabled ?? false;
  }

  /**
   * Lets a Developer account in for one support access (issue 291); its switch stays off. Logins from before it are
   * ended, as when any account is switched on. `setUserDisabled(userId, true)` ends the access.
   */
  @InjectTransactionManager()
  async startSupport(
    userId: string,
    support: SupportAccess,
    @MedusaContext() sharedContext: Context = {},
  ) {
    const [current] = await this.listStaffSecurities({ user_id: userId }, {}, sharedContext);
    const change = {
      disabled: true, // see `accountOff`
      sessions_revoked_at: sessionsRevokedStamp(),
      support_started_at: support.started_at,
      support_ends_at: support.ends_at,
      support_reason: support.reason,
      support_granted_by: support.granted_by,
      support_extras: support.extras,
    };
    if (current) {
      await this.updateStaffSecurities({ id: current.id, ...change }, sharedContext);
    } else {
      await this.createStaffSecurities({ user_id: userId, ...change }, sharedContext);
    }
    await this.endStaffSessions(userId, sharedContext);
  }

  /** Ends every session and token the account has: its password was reset (issue 288). */
  @InjectTransactionManager()
  async revokeSessions(userId: string, @MedusaContext() sharedContext: Context = {}) {
    const [current] = await this.listStaffSecurities({ user_id: userId }, {}, sharedContext);
    const change = { sessions_revoked_at: sessionsRevokedStamp() };
    if (current) {
      await this.updateStaffSecurities({ id: current.id, ...change }, sharedContext);
    } else {
      await this.createStaffSecurities({ user_id: userId, ...change }, sharedContext);
    }
    await this.endStaffSessions(userId, sharedContext);
  }

  /**
   * Ends the user's open `staff_session` rows (issue 288) when their sessions are revoked: the
   * revoke stamp already refuses them; this closes the records too (reason `revoked`).
   */
  @InjectTransactionManager()
  async endStaffSessions(userId: string, @MedusaContext() sharedContext: Context = {}) {
    const open = await this.listStaffSessions(
      { user_id: userId, ended_at: null },
      { select: ["id"] },
      sharedContext,
    );
    if (!open.length) return;
    const ended_at = new Date();
    await this.updateStaffSessions(
      open.map((s) => ({ id: s.id, ended_at, end_reason: "revoked" })),
      sharedContext,
    );
  }
}

export default StaffRbacModuleService;
