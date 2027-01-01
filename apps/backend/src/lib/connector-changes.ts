import { connectorDef } from "../modules/integrations/catalog";
import type { Values } from "../modules/integrations/service";

// A change to the payment gateways or the email service, for the email to the Owners
// (lib/settings-notice.ts): which connector and what kind of change, never a value.

const KINDS = {
  on: { en: "switched on", bn: "চালু করা হয়েছে" },
  off: { en: "switched off", bn: "বন্ধ করা হয়েছে" },
  sandbox: { en: "put in test mode", bn: "টেস্ট মোডে নেওয়া হয়েছে" },
  live: { en: "put in live mode", bn: "লাইভ মোডে নেওয়া হয়েছে" },
  keys: { en: "keys changed", bn: "গোপন কী বদলানো হয়েছে" },
  details: { en: "account details changed", bn: "অ্যাকাউন্টের তথ্য বদলানো হয়েছে" },
};
type Kind = keyof typeof KINDS;

/**
 * What a save changed, as `<connector>:<kind>`. `keys` are the names of the keys it replaced or
 * removed. Email has no switch: without one of its required boxes it sends nothing, so it is off.
 */
export function connectorChanges(
  slug: string,
  before: Values | null,
  after: Values,
  keys: readonly string[],
): string[] {
  const def = connectorDef(slug);
  if (!def || (def.category !== "payments" && slug !== "email")) return [];
  const old = before ?? {};
  const isOn = (v: Values) =>
    def.category === "payments"
      ? v.enabled === "on"
      : def.fields.every((f) => !f.required || f.secret || !!v[f.key]);
  const kinds: Kind[] = [];
  if (isOn(old) !== isOn(after)) kinds.push(isOn(after) ? "on" : "off");
  if (old.mode !== after.mode && (after.mode === "sandbox" || after.mode === "live")) {
    kinds.push(after.mode);
  }
  const other = def.fields.some(
    (f) => !f.secret && !["enabled", "mode"].includes(f.key) && old[f.key] !== after[f.key],
  );
  if (keys.length) kinds.push("keys");
  if (other) kinds.push("details");
  return kinds.map((kind) => `${slug}:${kind}`);
}

/**
 * The changes to the email connector after which an email may not arrive any more. Only another
 * sender name or reply-to address is none: the emails go out as before.
 */
export function riskyEmailChanges(
  before: Values,
  after: Values,
  keys: readonly string[],
): string[] {
  const changes = connectorChanges("email", before, after, keys);
  const harmless =
    changes.join() === "email:details" &&
    before.from_email === after.from_email &&
    before.provider === after.provider;
  return harmless ? [] : changes;
}

/** One row of the email for each connector; the changes in the order they come in. */
export function connectorParts(changes: readonly string[], sentBefore = false) {
  const slugs = [...new Set(changes.map((c) => c.split(":")[0]!))];
  return slugs.map((slug) => {
    const name = connectorDef(slug)?.name ?? slug;
    const kinds = changes.flatMap((c) => {
      const [of, kind] = c.split(":");
      return of === slug && kind! in KINDS ? [KINDS[kind as Kind]] : [];
    });
    const text = (l: "en" | "bn") => [...new Set(kinds.map((k) => k[l]))].join(", ");
    return {
      label: { en: `Integration: ${name}`, bn: `ইন্টিগ্রেশন: ${name}` },
      value: sentBefore
        ? {
            en: `${text("en")} (this email was sent just before the change)`,
            bn: `${text("bn")} (বদলের ঠিক আগে এই ইমেইল পাঠানো হয়েছে)`,
          }
        : { en: text("en"), bn: text("bn") },
    };
  });
}
