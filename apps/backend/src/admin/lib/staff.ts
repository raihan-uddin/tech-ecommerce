import matrix from "@technova/permissions/default-matrix.json";
import { hasAll, type MyPermissions } from "./permissions";

// Display rules for Roles & staff (#286, #290). They only decide what to show: every change is
// checked again by the server (guard, last-Owner lock, invite limits).

export type Locale = "en" | "bn";
export type Text = { en: string; bn: string };
export type RoleInfo = { key: string; name: Text; description: Text; permissions: string[] };
export type StaffRow = {
  id: string;
  email: string;
  first_name?: string | null;
  last_name?: string | null;
  role: string | null; // null = no role yet, or unknown while GET /admin/staff is pending
  disabled?: boolean; // undefined = unknown (GET /admin/staff pending)
};

export const OWNER_ROLE = "owner";
/** Roles a Manager (`staff.invite_limited`) may give; same list as the backend's matrix.ts. */
export const LIMITED_INVITE_ROLES = ["sales_showroom", "warehouse_stock"];

const LABELS = matrix.key_labels as Record<string, Text>;

/** "This person can / can't …" sentences for a role, in matrix key order. */
export function canCant(role: RoleInfo, locale: Locale): { can: string[]; cannot: string[] } {
  const granted = new Set(role.permissions);
  const label = (k: string) => LABELS[k]?.[locale] ?? k;
  return {
    can: matrix.keys.filter((k) => granted.has(k)).map(label),
    cannot: matrix.keys.filter((k) => !granted.has(k)).map(label),
  };
}

/** Roles the signed-in user may pick when inviting or changing a role. */
export function assignableRoles(me: MyPermissions | undefined, roles: RoleInfo[]): RoleInfo[] {
  if (hasAll(me, "staff.manage")) return roles;
  if (hasAll(me, "staff.invite_limited")) {
    return roles.filter((r) => LIMITED_INVITE_ROLES.includes(r.key));
  }
  return [];
}

/** Roles offered when inviting: nobody is invited as Owner (invite, then change the role). */
export function inviteRoles(assignable: RoleInfo[]): RoleInfo[] {
  return assignable.filter((r) => r.key !== OWNER_ROLE);
}

/** The only Owner whose account is on: cannot be switched off or lose the Owner role. */
export function isLastActiveOwner(row: StaffRow, staff: StaffRow[]): boolean {
  if (row.role !== OWNER_ROLE || row.disabled) return false;
  return staff.filter((s) => s.role === OWNER_ROLE && s.disabled === false).length === 1;
}

export type RowActions = { changeRole: boolean; toggleActive: boolean; note?: Text };

export function rowActions(
  row: StaffRow,
  staff: StaffRow[],
  me: MyPermissions | undefined,
  myUserId: string | undefined,
): RowActions {
  if (isLastActiveOwner(row, staff)) {
    return {
      changeRole: false,
      toggleActive: false,
      note: {
        en: "Only active Owner: give someone else the Owner role first.",
        bn: "একমাত্র সক্রিয় মালিক: আগে অন্য কাউকে মালিকের ভূমিকা দিন।",
      },
    };
  }
  const manage = hasAll(me, "staff.manage");
  const limited =
    !manage &&
    hasAll(me, "staff.invite_limited") &&
    (row.role === null || LIMITED_INVITE_ROLES.includes(row.role));
  return {
    changeRole: manage || limited,
    // Switching accounts on/off (incl. Developer support access) is Owner-only (staff.manage).
    toggleActive: manage && row.id !== myUserId,
  };
}

export function displayName(row: Pick<StaffRow, "email" | "first_name" | "last_name">): string {
  const name = [row.first_name, row.last_name].filter(Boolean).join(" ");
  return name || row.email;
}
