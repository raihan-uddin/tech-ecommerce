import { normalizeBdMobile } from "@technova/ui";
import type { FieldError } from "../demand.ts";

// Who to call about a lock that is out of stock (issue 609): name and an 11-digit 01… mobile, the
// rules of the backend's `RequestContactBody`.

export interface LockContact {
  name: string;
  phone: string;
  locale: "en" | "bn";
}

const FIELDS = [
  "leadName",
  "leadPhone",
  "leadErrorRequired",
  "leadErrorPhone",
  "leadBot",
  "leadLimited",
];
const ACCEPT = [
  "quoteAccept",
  "quoteAcceptFor",
  "quoteConfirmTitle",
  "quoteConfirmText",
  "quoteConfirmYes",
];
const only = <M extends object>(messages: M, keys: string[]): M =>
  Object.fromEntries(keys.map((key) => [key, messages[key as keyof M]])) as M;

/** The few messages `AcceptWithContact` needs in the browser, not the whole two groups. */
export const acceptMessages = <A extends object, B extends object>(messages: {
  account: A;
  builder: B;
}) => ({ account: only(messages.account, ACCEPT), builder: only(messages.builder, FIELDS) });

export function parseLockContact(
  form: FormData,
  locale: "en" | "bn",
): { ok: true; contact: LockContact } | { ok: false; errors: Record<string, FieldError> } {
  const read = (key: string) => {
    const v = form.get(key);
    return typeof v === "string" ? v.trim().slice(0, 120) : "";
  };
  const name = read("name");
  const raw = read("phone");
  const phone = normalizeBdMobile(raw);
  const errors: Record<string, FieldError> = {
    ...(name ? {} : { name: "required" as const }),
    ...(phone ? {} : { phone: raw ? ("phone" as const) : ("required" as const) }),
  };
  return name && phone ? { ok: true, contact: { name, phone, locale } } : { ok: false, errors };
}
