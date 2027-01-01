import {
  DEFAULT_ROLES,
  KEY_LABELS,
  PERMISSION_KEYS,
  type PermissionKey,
} from "@technova/permissions";

/**
 * Home's "Your access" (issue 2400): the role by its name and what it may do in plain words, from
 * the shared role matrix (@technova/permissions), not a count of permission keys.
 */

/** The role's name ("Order manager"); a role the matrix does not know by its key, readable. */
export function roleName(role: string): string {
  const known = (DEFAULT_ROLES as Partial<Record<string, { name: { en: string } }>>)[role];
  if (known) return known.name.en;
  const words = role.replace(/[_-]+/g, " ").trim();
  return words ? words[0]!.toUpperCase() + words.slice(1) : role;
}

/** What the person may do, one plain sentence per right, in the matrix's order. */
export function rightsInWords(permissions: readonly string[]): string[] {
  const granted = new Set(permissions);
  const known = PERMISSION_KEYS.filter((k) => granted.has(k)).map((k) => KEY_LABELS[k]?.en ?? k);
  // A right newer than this app's copy of the matrix: still listed, by its key.
  const other = [...granted].filter((k) => !PERMISSION_KEYS.includes(k as PermissionKey)).sort();
  return [...known, ...other];
}
