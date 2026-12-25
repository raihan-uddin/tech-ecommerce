import { readFileSync } from "node:fs";

/**
 * The default role matrix from `@technova/permissions` (#281). Read as JSON at runtime so tsc
 * does not pull the workspace package into the backend's CommonJS program (as with clients).
 */
export type Text = { en: string; bn: string };
export type RoleDefinition = {
  name: Text;
  description: Text;
  permissions: string[];
  disabled_by_default?: boolean;
};
export type Matrix = {
  keys: string[];
  custom_role_denied: string[]; // keys the shop's own roles never get (#287)
  needs: Record<string, string[]>; // key → what a role with it must also be able to view (#287)
  key_labels: Record<string, Text>;
  roles: Record<string, RoleDefinition>;
};

const specifier: string = "@technova/permissions/default-matrix.json";
export const MATRIX: Matrix = JSON.parse(readFileSync(require.resolve(specifier), "utf8"));

export const OWNER_ROLE = "owner";
export const DEVELOPER_ROLE = "developer";
/**
 * What the Owner may add to one support access (issue 291); never part of the Developer role
 * itself, and gone when the access ends. Refunds are not on this list and never will be.
 */
export const SUPPORT_EXTRAS = [
  "integrations.keys.edit",
  "settings.edit",
  "customers.export",
] as const;
/** Roles a user with `staff.invite_limited` (Manager) may assign (matrix: Sales, Warehouse only). */
export const LIMITED_INVITE_ROLES = ["sales_showroom", "warehouse_stock"];
/** Roles scoped to a showroom / warehouse location (#752). */
export const LOCATION_SCOPED_ROLES = ["sales_showroom", "warehouse_stock"];

/** Whether a role is scoped to a location: those two and every copy of them (#287). */
export const isLocationScoped = (role: { key: string; base_role_key?: string | null }) =>
  LOCATION_SCOPED_ROLES.includes(role.base_role_key ?? role.key);

export const isDeniedForCustomRole = (key: string) => MATRIX.custom_role_denied.includes(key);

/**
 * The stored keys of a role that count. An own role can hold a key this release does not know (made
 * on a newer one; it stays stored, so going forward again loses nothing) or one that own roles may
 * no longer have (the seed removes it): neither gives anything.
 */
export const countingKeys = (role: { is_default: boolean }, keys: string[]) =>
  role.is_default ? keys : keys.filter((k) => MATRIX.keys.includes(k) && !isDeniedForCustomRole(k));

/** A role name as people read it: no invisible characters, outer spaces or capitals. */
const plainName = (name: string) =>
  name
    .normalize("NFC")
    .replace(/[\p{C}\p{Default_Ignorable_Code_Point}\u2800]/gu, "")
    .trim()
    .toLowerCase();

/**
 * Something must be left to read, and no control or text-direction characters: those make a name
 * look like another one. The joiners inside Bangla words are fine.
 */
export const isReadableName = (name: string) =>
  plainName(name) !== "" && !/[\p{Cc}\p{Bidi_Control}]/u.test(name);

/** Whether one of `name`'s two texts is a name one of `others` already has, in either language. */
export function nameTaken(name: Text, others: unknown[]): boolean {
  const used = new Set(
    others.flatMap((o) => Object.values((o ?? {}) as Record<string, string>)).map(plainName),
  );
  return used.has(plainName(name.en)) || used.has(plainName(name.bn));
}
