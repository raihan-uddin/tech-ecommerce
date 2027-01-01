import { otherAddresses } from "../notifications/gate";

// Text that somebody typed elsewhere, on its way into an email: a mail app makes a link of a web
// address in it, and a link in the shop's email looks like the shop's own.

const hasAddress = (text: string) => otherAddresses(text, []).length > 0;

/** The text, or null when it has a web address in it. */
export const withoutAddress = (text: string | null | undefined): string | null =>
  text && !hasAddress(text) ? text : null;

const TITLE = /^(md|mst|mr|mrs|ms|dr|engr|prof)\.(?=\p{L})/iu;
/** A person's name; "Md.Rahim", which reads like an address, as "Md. Rahim". */
export const personName = (name: string | null | undefined): string | null =>
  withoutAddress(name?.replace(TITLE, "$1. "));

/** Text that must stay, such as a product's name: an address in it is written so that it is no link. */
export function unlinked(text: string): string {
  if (!hasAddress(text)) return text;
  const spaced = text.replace(/:\/\//g, " ").replace(/(?<!\d)\.(?=\S)|\.(?=[^\d\s])/g, ". ");
  return hasAddress(spaced) ? spaced.replace(/[.:/@]+/g, " ") : spaced;
}
