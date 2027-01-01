// Settings → Staff (issue 286 in the old admin, moved here): display rules only. Every change is
// checked again by the server: the route table, the last-Owner lock, the invite limits and the
// location scope (apps/backend/src/api/admin/staff, users/:id/role, disable, enable).

import { ApiError } from "./api-state.ts";
import { oldAdminPage } from "./nav.ts";

export type RoleName = { en: string; bn?: string };
export type RoleInfo = {
  key: string;
  name: RoleName;
  /** A copy of a default role: the role it was copied from (decides the location rule). */
  base_role_key: string | null;
};
export type LocationOption = { id: string; name: string };
export type StaffRow = {
  id: string;
  email: string;
  first_name?: string | null;
  last_name?: string | null;
  /** null: no role yet. */
  role: string | null;
  location_id?: string | null;
  disabled: boolean;
  /** Sign-in locked after wrong passwords: only for `staff.manage`. */
  locked?: { locked_until: string; everywhere: boolean } | null;
  /** Two-factor set up: only for `staff.manage` (null or false for everyone else). */
  mfa?: boolean | null;
};
/** Medusa's core invite (GET /admin/invites); the token is never in it (hideInviteToken). */
export type Invite = { id: string; email: string; accepted: boolean; expires_at: string };
/** GET /admin/staff/invites: the role each waiting invite gives, and what this person may do. */
export type InviteInfo = {
  roles: Record<string, string>;
  email_ready: boolean;
  link_ids: string[];
};

export const OWNER_ROLE = "owner";
export const DEVELOPER_ROLE = "developer";
/** Roles a Manager (`staff.invite_limited`) may give; the backend's matrix.ts has the same list. */
export const LIMITED_INVITE_ROLES = ["sales_showroom", "warehouse_stock"];
/** Roles for one showroom or warehouse (#752), as the backend's location-scope.ts. */
const LOCATION_SCOPED_ROLES = ["sales_showroom", "warehouse_stock"];

export const canManage = (rights: readonly string[]) => rights.includes("staff.manage");
export const mayOpen = (rights: readonly string[]) =>
  canManage(rights) || rights.includes("staff.invite_limited");

/** Whether this role (or the one it was copied from) is for one showroom or warehouse. */
export function needsLocation(role: Pick<RoleInfo, "key" | "base_role_key"> | undefined): boolean {
  return !!role && LOCATION_SCOPED_ROLES.includes(role.base_role_key ?? role.key);
}

/** Roles this person may invite with: nobody as Owner (invite, then the Owner changes it). */
export function inviteRoles(rights: readonly string[], roles: readonly RoleInfo[]): RoleInfo[] {
  const open = canManage(rights)
    ? roles
    : rights.includes("staff.invite_limited")
      ? roles.filter((r) => LIMITED_INVITE_ROLES.includes(r.key))
      : [];
  return open.filter((r) => r.key !== OWNER_ROLE);
}

/** The only Owner whose account is on: cannot be switched off or lose the Owner role. */
export function isLastActiveOwner(row: StaffRow, staff: readonly StaffRow[]): boolean {
  if (row.role !== OWNER_ROLE || row.disabled) return false;
  return staff.filter((s) => s.role === OWNER_ROLE && !s.disabled).length === 1;
}

export type RowActions = {
  /** Change role, and switch the account off or on: the Owner (`staff.manage`) only. */
  changeRole: boolean;
  toggle: boolean;
  /** Why neither is offered, when it is not simply the role. */
  note?: "lastOwner" | "developer";
};

/**
 * What the row offers. Developer accounts are on only while the Owner gives support access,
 * which stays in the old admin (issue 291). Nobody switches their own account off.
 */
export function rowActions(
  row: StaffRow,
  staff: readonly StaffRow[],
  rights: readonly string[],
  myId: string | null,
): RowActions {
  if (!canManage(rights)) return { changeRole: false, toggle: false };
  if (isLastActiveOwner(row, staff)) return { changeRole: false, toggle: false, note: "lastOwner" };
  if (row.role === DEVELOPER_ROLE) return { changeRole: false, toggle: false, note: "developer" };
  return { changeRole: true, toggle: row.id !== myId };
}

export function displayName(row: Pick<StaffRow, "email" | "first_name" | "last_name">): string {
  return [row.first_name, row.last_name].filter(Boolean).join(" ") || row.email;
}

/** Waiting invites only, soonest to expire first. */
export function waitingInvites(invites: readonly Invite[]): Invite[] {
  return invites
    .filter((i) => !i.accepted)
    .sort((a, b) => a.expires_at.localeCompare(b.expires_at));
}

export const isExpired = (invite: Invite, now = Date.now()) =>
  new Date(invite.expires_at).getTime() < now;

/**
 * The link an invited person opens: Medusa's own invite page on admin.<domain>, exactly as the old
 * admin copies it (`/app/invite?token=…`). New staff set their password there. Null without a
 * valid shop host, or a token that is not one.
 */
export function inviteLink(storeHost: string, token: string): string | null {
  if (!/^[A-Za-z0-9._-]{10,2000}$/.test(token)) return null;
  return oldAdminPage(storeHost, `/invite?token=${encodeURIComponent(token)}`);
}

export type InviteForm = { email: string; role: string; location: string };

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** The body of POST /admin/staff/invites, or null while the form is not complete. */
export function inviteBody(
  form: InviteForm,
  roles: readonly RoleInfo[],
): { email: string; role: string; location_id?: string } | null {
  const email = form.email.trim().toLowerCase();
  const role = roles.find((r) => r.key === form.role);
  if (!EMAIL.test(email) || email.length > 254 || !role) return null;
  if (!needsLocation(role)) return { email, role: role.key };
  return form.location ? { email, role: role.key, location_id: form.location } : null;
}

/**
 * The body of POST /admin/users/:id/role. A role for one location sends the chosen one; any other
 * role sends none, as the old admin does (the server then keeps no location).
 */
export function roleBody(
  form: { role: string; location: string },
  roles: readonly RoleInfo[],
): { role: string; location_id?: string } | null {
  const role = roles.find((r) => r.key === form.role);
  if (!role) return null;
  if (!needsLocation(role)) return { role: role.key };
  return form.location ? { role: role.key, location_id: form.location } : null;
}

export const staffPath = (id: string, what: "role" | "disable" | "enable") =>
  `/admin/users/${id}/${what}` as const;
export const invitePath = (id: string) => `/admin/invites/${id}` as const;
export const inviteLinkPath = (id: string) => `/admin/staff/invites/${id}/link` as const;

export type StaffError = "forbidden" | "invalid" | "gone" | "unavailable";

/** One of the screen's own sentences for a failed change: never the API's words. */
export function staffError(err: unknown): StaffError {
  const status = err instanceof ApiError ? err.status : 0;
  if (status === 403) return "forbidden";
  if (status === 400 || status === 409 || status === 422) return "invalid";
  if (status === 404) return "gone";
  return "unavailable";
}
