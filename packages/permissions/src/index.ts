import matrix from "../default-matrix.json" with { type: "json" };

/**
 * Permission keys and the default role matrix (#281). The data lives in
 * `default-matrix.json` (owner-confirmed, data-model.md §2.9); this file only types it.
 */

export type Locale = "en" | "bn";
export type Text = Record<Locale, string>;
export type PermissionKey = (typeof matrix.keys)[number];
export type RoleKey = keyof typeof matrix.roles;

export type RoleDefinition = {
  name: Text;
  description: Text;
  permissions: PermissionKey[];
  disabled_by_default?: boolean;
};

export const PERMISSION_KEYS = matrix.keys as PermissionKey[];
export const KEY_LABELS = matrix.key_labels as Record<PermissionKey, Text>;
export const DEFAULT_ROLES = matrix.roles as Record<RoleKey, RoleDefinition>;

/** Plain-language "can" and "can't" lists for a role, for the role screen and invite preview. */
export function canCant(role: RoleKey, locale: Locale): { can: string[]; cannot: string[] } {
  const granted = new Set(DEFAULT_ROLES[role].permissions);
  const label = (k: PermissionKey) => KEY_LABELS[k]![locale];
  return {
    can: PERMISSION_KEYS.filter((k) => granted.has(k)).map(label),
    cannot: PERMISSION_KEYS.filter((k) => !granted.has(k)).map(label),
  };
}
