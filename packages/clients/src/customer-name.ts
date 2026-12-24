import { checkedName, publicStaffName } from "./staff-name.ts";

/**
 * The name customers see for another customer (follow-up of issue 1736): on reviews, questions and
 * their JSON-LD. The saved name is the first name as typed plus the last initial, so it can be an
 * email address, an account id, or a phone number or the first part of one ("+880", "01711 U.").
 * Null = show the neutral word "Customer" in the page's language.
 *
 * Shown only when the first word has a letter and the name has fewer than three digits, in any
 * script: a real name has none, and a neutral word instead of "Rahim123" costs nothing. Pure; no
 * `import.meta` here: the backend's Jest loads this file.
 */
export function publicCustomerName(name: unknown): string | null {
  const shown = publicStaffName(name);
  if (!shown) return null;
  // Checked without invisible characters (`checkedName`); the shown name keeps them.
  const plain = checkedName(String(name)).trim();
  if (!/\p{L}/u.test(plain.split(/\s+/)[0]!)) return null;
  if ((plain.match(/\p{N}/gu)?.length ?? 0) >= 3) return null;
  // An account id: cus_…, cusacc_…, user_….
  return /(^|[^a-z])[a-z]+_[0-9a-z]{20,}/i.test(plain) ? null : shown;
}
