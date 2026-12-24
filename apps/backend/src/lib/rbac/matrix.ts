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
  key_labels: Record<string, Text>;
  roles: Record<string, RoleDefinition>;
};

const specifier: string = "@technova/permissions/default-matrix.json";
export const MATRIX: Matrix = JSON.parse(readFileSync(require.resolve(specifier), "utf8"));

export const OWNER_ROLE = "owner";
export const DEVELOPER_ROLE = "developer";
/** Roles a user with `staff.invite_limited` (Manager) may assign (matrix: Sales, Warehouse only). */
export const LIMITED_INVITE_ROLES = ["sales_showroom", "warehouse_stock"];
/** Roles scoped to a showroom / warehouse location (#752). */
export const LOCATION_SCOPED_ROLES = ["sales_showroom", "warehouse_stock"];

/** Whether a role is scoped to a location: those two and every copy of them (#287). */
export const isLocationScoped = (role: { key: string; base_role_key?: string | null }) =>
  LOCATION_SCOPED_ROLES.includes(role.base_role_key ?? role.key);

export const isDeniedForCustomRole = (key: string) => MATRIX.custom_role_denied.includes(key);
