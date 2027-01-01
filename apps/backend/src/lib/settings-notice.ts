import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { AUDIT_LOG_MODULE } from "../modules/audit-log";
import type AuditLogModuleService from "../modules/audit-log/service";
import { courierName } from "./couriers";
import { eventLabels } from "./notifications/gate";

// The settings that decide where customers, and the shop's order emails, are led: the Owners get an
// email when one of them changes (jobs/settings-notice.ts). The save writes the names of what
// changed into its activity log entry (`after._changed`); the email is built from these entries.

type Pair = { en: string; bn: string };
type Value = Record<string, unknown>;

export const WATCHED_SETTINGS = ["notifications", "couriers", "business", "order_alerts"] as const;
type Watched = (typeof WATCHED_SETTINGS)[number];
const isWatched = (key: string): key is Watched =>
  (WATCHED_SETTINGS as readonly string[]).includes(key);
const actionOf = (key: Watched) => `settings.${key}.update`;

const CONTACTS: Record<string, Pair> = {
  hotline: { en: "Hotline", bn: "হটলাইন" },
  phones: { en: "Phone numbers", bn: "ফোন নম্বর" },
  whatsapp: { en: "WhatsApp", bn: "WhatsApp" },
  "emails.info": { en: "Email: general", bn: "ইমেইল: সাধারণ" },
  "emails.sales": { en: "Email: sales", bn: "ইমেইল: সেলস" },
  "emails.support": { en: "Email: support", bn: "ইমেইল: সাপোর্ট" },
  "address.maps_url": { en: "Google Maps link", bn: "Google Maps লিংক" },
  "social.facebook": { en: "Facebook link", bn: "Facebook লিংক" },
  "social.youtube": { en: "YouTube link", bn: "YouTube লিংক" },
  "social.instagram": { en: "Instagram link", bn: "Instagram লিংক" },
  "social.tiktok": { en: "TikTok link", bn: "TikTok লিংক" },
  "social.linkedin": { en: "LinkedIn link", bn: "LinkedIn লিংক" },
};

const object = (v: unknown) => (v && typeof v === "object" ? (v as Value) : {});
const at = (v: unknown, path: string) => path.split(".").reduce((o, k) => object(o)[k], v);

/** What is watched in one setting, by name. */
function partsOf(key: Watched, value: unknown): Value {
  if (key === "notifications") return object(object(value).templates);
  if (key === "couriers") return object(object(value).tracking_url_templates);
  if (key === "order_alerts") return { emails: object(value).emails };
  return Object.fromEntries(Object.keys(CONTACTS).map((path) => [path, at(value, path)]));
}

/** Names of the watched parts that a save changed. */
export function changedParts(key: string, before: unknown, after: unknown): string[] {
  if (!isWatched(key)) return [];
  const [old, now] = [partsOf(key, before), partsOf(key, after)];
  const text = (v: unknown) => JSON.stringify(v || null);
  return [...new Set([...Object.keys(old), ...Object.keys(now)])].filter(
    (name) => text(old[name]) !== text(now[name]),
  );
}

type Row = { action: string; part: string; first: Date; last: Date; who: string[] };

/** The watched parts changed in [since, until), however many saves it were. */
export async function changedBetween(container: MedusaContainer, since: Date, until: Date) {
  const pg = container.resolve(ContainerRegistrationKeys.PG_CONNECTION) as unknown as {
    raw(sql: string, bindings: unknown[]): Promise<{ rows: Row[] }>;
  };
  const { rows } = await pg.raw(
    `select a.action, c.part, min(a.created_at) as first, max(a.created_at) as last,
            array_agg(distinct coalesce(a.actor_email, '')) as who
       from audit_entry a
      cross join lateral jsonb_array_elements_text(a.after->'_changed') as c(part)
      where a.action = any(?) and a.created_at >= ? and a.created_at < ?
        and jsonb_typeof(a.after->'_changed') = 'array'
      group by a.action, c.part
      order by min(a.created_at), c.part`,
    [WATCHED_SETTINGS.map(actionOf), since, until],
  );
  return rows;
}

const auditLog = (container: MedusaContainer) =>
  container.resolve<AuditLogModuleService>(AUDIT_LOG_MODULE);

/** One setting before and after the window; a link without its "?" part, as the log keeps it. */
async function startAndEnd(container: MedusaContainer, key: Watched, since: Date, until: Date) {
  const entry = async (order: "ASC" | "DESC") =>
    (
      await auditLog(container).listAuditEntries(
        { action: actionOf(key), created_at: { $gte: since, $lt: until } },
        { take: 1, order: { created_at: order } },
      )
    )[0];
  const [first, last] = [await entry("ASC"), await entry("DESC")];
  // The log keeps only the start of a very long value (lib/audit/record.ts).
  const cut = [first?.before, last?.after].some((v) => object(v)._truncated === true);
  return [partsOf(key, first?.before), partsOf(key, last?.after), cut] as const;
}

const addresses = (v: unknown) =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
/** The addresses in `old` that are not in `now`. */
export const without = (old: unknown, now: unknown) => {
  const kept = new Set(addresses(now).map((x) => x.toLowerCase()));
  return addresses(old).filter((x) => !kept.has(x.toLowerCase()));
};

/** As on the settings page (admin/routes/settings/business). */
const PHONE_LABELS: Record<string, Pair | undefined> = {
  sales: { en: "Sales", bn: "সেলস" },
  support: { en: "Support", bn: "সাপোর্ট" },
  installation: { en: "Installation", bn: "ইনস্টলেশন" },
  accounts: { en: "Accounts", bn: "হিসাব" },
  other: { en: "Other", bn: "অন্যান্য" },
};

const MAX_TEXT = 300;
function shown(value: unknown, locale: keyof Pair): string {
  const label = (v: unknown) => PHONE_LABELS[String(v)]?.[locale] ?? String(v);
  return Array.isArray(value)
    ? value.map((p) => `${label(object(p).label)}: ${object(p).number}`).join(", ")
    : String(value ?? "");
}
const short = (text: string) => (text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT)}…` : text);
const TOO_LONG: Pair = {
  en: "changed (too long for this email: look in the settings)",
  bn: "বদলানো হয়েছে (লেখাটি এই ইমেইলের জন্য বেশি বড়: সেটিংসে দেখুন)",
};
export const fromTo = (old: unknown, now: unknown): Pair => {
  const [from, to] = [shown(old, "en"), shown(now, "en")];
  const [a, b] = [short(from), short(to)];
  if (a === b && from !== to) return TOO_LONG;
  const [oldBn, nowBn] = [short(shown(old, "bn")), short(shown(now, "bn"))];
  // The same at both ends: changed and set back, or changed after the "?" of a link.
  if (a === b) {
    return /^https?:/i.test(a)
      ? {
          en: `${a} (the part after the “?” was changed, or the link was changed and set back)`,
          bn: `${a} (“?”-এর পরের অংশ বদলানো হয়েছে, অথবা লিংকটি বদলে আবার আগের মতো করা হয়েছে)`,
        }
      : {
          en: `${a || "empty"} (changed and set back)`,
          bn: `${oldBn || "ফাঁকা"} (বদলে আবার আগের মতো করা হয়েছে)`,
        };
  }
  return {
    en: `${a || "empty"} → ${b || "empty"}`,
    bn: `${oldBn || "ফাঁকা"} → ${nowBn || "ফাঁকা"}`,
  };
};

export type SettingsChange = {
  who: string[];
  first: Date;
  last: Date;
  parts: { label: Pair; value: Pair }[];
};

/** What the email to the Owners says, or null when nothing watched changed in the window. */
export async function settingsChange(
  container: MedusaContainer,
  since: Date,
  until: Date,
): Promise<SettingsChange | null> {
  const rows = await changedBetween(container, since, until);
  if (!rows.length) return null;
  const names = (key: Watched) => rows.filter((r) => r.action === actionOf(key)).map((r) => r.part);
  const parts: SettingsChange["parts"] = [];

  const events = names("notifications").map((e) => eventLabels[e] ?? { en: e, bn: e });
  if (events.length) {
    parts.push({
      label: { en: "Messages to customers and staff", bn: "গ্রাহক ও স্টাফদের মেসেজ" },
      value: {
        en: events.map((e) => e.en).join(", "),
        bn: events.map((e) => e.bn).join(", "),
      },
    });
  }
  for (const key of ["couriers", "business"] as const) {
    const changed = names(key);
    if (!changed.length) continue;
    const [old, now, cut] = await startAndEnd(container, key, since, until);
    for (const name of changed) {
      const courier = courierName(name) ?? name;
      parts.push({
        label:
          key === "couriers"
            ? { en: `Tracking link of ${courier}`, bn: `${courier}-এর ট্র্যাকিং লিংক` }
            : (CONTACTS[name] ?? { en: name, bn: name }),
        value: cut ? TOO_LONG : fromTo(old[name], now[name]),
      });
    }
  }
  // Only how many: an Owner can look at the addresses in Settings.
  if (names("order_alerts").length) {
    const [old, now] = await startAndEnd(container, "order_alerts", since, until);
    const added = without(now.emails, old.emails).length;
    const removed = without(old.emails, now.emails).length;
    parts.push({
      label: { en: "Order alert addresses", bn: "অর্ডার অ্যালার্টের ঠিকানা" },
      value:
        added || removed
          ? {
              en: `${added} added, ${removed} removed`,
              bn: `${added}টি যোগ হয়েছে, ${removed}টি বাদ গেছে`,
            }
          : {
              en: "changed, but no address was added or removed",
              bn: "বদলানো হয়েছে, তবে কোনো ঠিকানা যোগ বা বাদ হয়নি",
            },
    });
  }
  const times = rows.flatMap((r) => [+new Date(r.first), +new Date(r.last)]);
  return {
    who: [...new Set(rows.flatMap((r) => r.who))].filter(Boolean).sort(),
    first: new Date(Math.min(...times)),
    last: new Date(Math.max(...times)),
    parts,
  };
}

/** Addresses taken off the order alert list in [since, until), with the entry of the last time. */
export async function removedAddresses(container: MedusaContainer, since: Date, until: Date) {
  const entries = await auditLog(container).listAuditEntries(
    { action: actionOf("order_alerts"), created_at: { $gte: since, $lt: until } },
    { select: ["id", "before", "after"], take: 100, order: { created_at: "DESC" } },
  );
  const removed = new Map<string, { to: string; entry_id: string }>();
  for (const e of entries) {
    for (const to of without(object(e.before).emails, object(e.after).emails)) {
      if (!removed.has(to.toLowerCase())) removed.set(to.toLowerCase(), { to, entry_id: e.id });
    }
  }
  return [...removed.values()];
}
