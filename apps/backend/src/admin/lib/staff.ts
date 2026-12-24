import matrix from "@technova/permissions/default-matrix.json";
import type { Lang, Text } from "./i18n";
import { hasAll, type MyPermissions } from "./permissions";

// Display rules for Roles & staff (#286, #290). They only decide what to show: every change is
// checked again by the server (guard, last-Owner lock, invite limits).

export type RoleInfo = {
  key: string;
  name: Text;
  description: Text;
  permissions: string[];
  is_default: boolean;
  base_role_key: string | null; // of a copy: the default role it goes back to (#287)
  mfa_required: boolean; // must sign in with two-factor authentication (issue 289)
};
export type LocationOption = { id: string; name: string };
export type StaffRow = {
  id: string;
  email: string;
  first_name?: string | null;
  last_name?: string | null;
  role: string | null; // null = no role yet, or unknown while GET /admin/staff is pending
  location_id?: string | null; // showroom / warehouse scope for location-scoped roles (#752)
  disabled?: boolean; // undefined = unknown (GET /admin/staff pending)
  /** Sign-in locked after wrong passwords (issue 288): until when, and whether on every network. */
  locked?: { locked_until: string; everywhere: boolean } | null;
  /** Two-factor authentication set up (issue 289); null = not for this viewer. */
  mfa?: boolean | null;
};

export const OWNER_ROLE = "owner";
/** Roles a Manager (`staff.invite_limited`) may give; same list as the backend's matrix.ts. */
export const LIMITED_INVITE_ROLES = ["sales_showroom", "warehouse_stock"];
/** Roles that require a showroom / warehouse location scope (#752). */
export const LOCATION_SCOPED_ROLES = ["sales_showroom", "warehouse_stock"];

/** Whether this role (or the one it was copied from) is for one showroom / warehouse (#752). */
export function needsLocation(role: Pick<RoleInfo, "key" | "base_role_key"> | undefined): boolean {
  return !!role && LOCATION_SCOPED_ROLES.includes(role.base_role_key ?? role.key);
}

const LABELS = matrix.key_labels as Record<string, Text>;
export const keyLabel = (key: string, locale: Lang) => LABELS[key]?.[locale] ?? key;

/** Keys the shop's own roles never get (#287); the server refuses them too. */
export const DENIED_CUSTOM_KEYS = matrix.custom_role_denied;
/** The keys an own role may have, in groups by area (the part before the dot), in matrix order. */
export const PERMISSION_GROUPS: string[][] = [
  ...matrix.keys
    .filter((k) => !DENIED_CUSTOM_KEYS.includes(k))
    .reduce((groups, k) => {
      const area = k.split(".")[0]!;
      return groups.set(area, [...(groups.get(area) ?? []), k]);
    }, new Map<string, string[]>())
    .values(),
];

const NEEDS: Record<string, string[]> = matrix.needs;
/** The keys after a switch: a change comes on with what it needs, and goes off with it. */
export const switchKey = (keys: string[], key: string, on: boolean): string[] =>
  on
    ? [...new Set([...keys, key, ...(NEEDS[key] ?? [])])]
    : keys.filter((k) => k !== key && !NEEDS[k]?.includes(key));

/** What a stored list lacks: a later release can add a pair the role was saved without. */
export const missingNeeds = (keys: string[]): string[] => [
  ...new Set(keys.flatMap((k) => NEEDS[k] ?? []).filter((n) => !keys.includes(n))),
];

/** The Owner and Developer roles have no copies. */
export const canDuplicate = (role: RoleInfo) => !["owner", "developer"].includes(role.key);

/** "This person can / can't …" sentences for a role, in matrix key order. */
export function canCant(role: RoleInfo, locale: Lang): { can: string[]; cannot: string[] } {
  const granted = new Set(role.permissions);
  const label = (k: string) => keyLabel(k, locale);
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
        bn: "একমাত্র সক্রিয় মালিক: আগে অন্য কাউকে মালিকের রোল দিন।",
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
