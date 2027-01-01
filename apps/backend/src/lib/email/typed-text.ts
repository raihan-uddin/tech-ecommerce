import { otherAddresses, unlinked } from "../notifications/gate";

// Text that somebody typed elsewhere, on its way into an email: a mail app makes a link of a web
// address in it, and a link in the shop's email looks like the shop's own. `unlinked` writes a name
// or an address ("S.M.Karim", "R.K.Mission Road") so that it is none, and keeps all of it.

/** What a name, an address line or a title can be long (lib/address-limits.ts); the rest is cut. */
const MAX = 600;
export const unlinkedText = (text: string) => unlinked(text.slice(0, MAX));

/** The text, or null when it has a web address in it. */
export const withoutAddress = (text: string | null | undefined): string | null =>
  text && !otherAddresses(text.slice(0, MAX), []).length ? text.slice(0, MAX) : null;

/** "other.com/pay" and "a@other.com", but not "M/S Rahim Traders" and "Sales @ Shop". */
const isLink = (text: string) =>
  /:\/\/|www\.|\S@\S/i.test(text) ||
  (text.match(/[^\s/\\]+(?=[/\\])/g) ?? []).some((part) => otherAddresses(part, []).length);

/** The name of a person or a courier; null for one that is plainly a web or email address. */
export function nameOf(name: string | null | undefined): string | null {
  const plain = name
    ?.slice(0, MAX)
    .normalize("NFKC")
    .replace(/\p{Cf}/gu, "");
  return !plain || isLink(plain) ? null : unlinkedText(name!);
}

/** A mobile number as typed: only what a number is written with. */
export const phoneOf = (phone: string | null | undefined): string | null =>
  (phone ?? "")
    .slice(0, 40)
    .replace(/[,;/|]/g, " ")
    .replace(/[^\p{Nd}+() -]/gu, "")
    .replace(/ +/g, " ")
    .trim() || null;
