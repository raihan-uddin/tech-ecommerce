/**
 * A name as the public name rules check it, never as it is shown: compatibility forms unified
 * (full-width and small "@" and digits) and invisible characters removed, so none can split an
 * email or an id. The shown name keeps them: Bangla spelling needs the zero-width joiners.
 */
export const checkedName = (name: string) =>
  name.normalize("NFKC").replace(/[\p{Cf}\p{Default_Ignorable_Code_Point}]|(?!\s)\p{Cc}/gu, "");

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
  // The name as typed: `\s` takes the invisible U+FEFF for a space, which would split an id.
  const checked = checkedName(name);
  if (!/[\p{L}\p{N}]/u.test(checked)) return null;
  return /@|user_[0-9a-z]{20,}/i.test(checked) ? null : shown;
}
