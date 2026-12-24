/**
 * The name customers see for a staff member (issue 1736): on answers, comparison pages, guides and
 * their JSON-LD. One rule for the backend, the admin and the storefront. An email address, text
 * that holds one, a user id or a name without a letter or digit is never a public name: the caller
 * then shows the shop's name (admin Settings, in the page's language). Rows saved before the rule
 * are read through it too. Pure; no `import.meta` here: the backend's Jest loads this file.
 */
export function publicStaffName(name: unknown): string | null {
  if (typeof name !== "string") return null;
  const shown = name.replace(/\s+/g, " ").trim();
  if (!/[\p{L}\p{N}]/u.test(shown)) return null;
  // NFKC: the full-width and small forms of "@" count as "@".
  return /@|\buser_[0-9a-z]{20,}/i.test(shown.normalize("NFKC")) ? null : shown;
}
