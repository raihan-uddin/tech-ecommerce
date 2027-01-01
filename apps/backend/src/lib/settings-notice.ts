import { isDeepStrictEqual } from "node:util";
import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { AUDIT_LOG_MODULE } from "../modules/audit-log";
import type AuditLogModuleService from "../modules/audit-log/service";
import { LEFT_OUT } from "./audit/record";
import { connectorParts } from "./connector-changes";
import { WENT_OUT } from "./email/interrupted";
import { STAFF_SETTINGS_CHANGED } from "./email/templates";
import { courierName } from "./couriers";
import { eventLabels, unlinked } from "./notifications/gate";

// The settings that decide where customers, and the shop's order emails, are led: the Owners get an
// email when one of them changes (jobs/settings-notice.ts). The save writes the names of what
// changed into its activity log entry (`after._changed`); the email is built from these entries.

type Pair = { en: string; bn: string };
type Value = Record<string, unknown>;

export const WATCHED_SETTINGS = ["notifications", "couriers", "business", "order_alerts"] as const;
type Watched = (typeof WATCHED_SETTINGS)[number];
const isWatched = (key: string): key is Watched =>
  (WATCHED_SETTINGS as readonly string[]).includes(key);
/** Payment gateways and the email service; their changes come as lib/connector-changes.ts names them. */
const CONNECTOR_ACTIONS = ["integration.update", "integration.key_removed"];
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
  // Nobody is told anything else when only the order of the addresses changes.
  if (key === "order_alerts") return { emails: [...addresses(object(value).emails)].sort() };
  return Object.fromEntries(Object.keys(CONTACTS).map((path) => [path, at(value, path)]));
}

/** Without what is empty: "", null, [] and {} are the same as nothing saved. */
function filled(value: unknown): unknown {
  if (Array.isArray(value)) return value.length ? value.map(filled) : null;
  if (!value || typeof value !== "object") return value === "" ? null : (value ?? null);
  const kept = Object.entries(value)
    .map(([k, v]) => [k, filled(v)] as const)
    .filter(([, v]) => v !== null);
  return kept.length ? Object.fromEntries(kept) : null;
}
/** Also when the keys come in another order, as the database returns them. */
const same = (a: unknown, b: unknown) => isDeepStrictEqual(filled(a), filled(b));

/** Names of the watched parts that a save changed. */
export function changedParts(key: string, before: unknown, after: unknown): string[] {
  if (!isWatched(key)) return [];
  const [old, now] = [partsOf(key, before), partsOf(key, after)];
  return [...new Set([...Object.keys(old), ...Object.keys(now)])].filter(
    (name) => !same(old[name], now[name]),
  );
}

type Row = {
  action: string;
  part: string;
  first: Date;
  last: Date;
  saves: number;
  who: string[];
};
type Pg = { raw<T>(sql: string, bindings: unknown[]): Promise<{ rows: T[] }> };
const pgOf = (container: MedusaContainer) =>
  container.resolve(ContainerRegistrationKeys.PG_CONNECTION) as unknown as Pg;

/** The watched parts changed in [since, until), however many saves it were. */
export async function changedBetween(container: MedusaContainer, since: Date, until: Date) {
  const { rows } = await pgOf(container).raw<Row>(
    `select a.action, c.part, min(a.created_at) as first, max(a.created_at) as last,
            count(*)::int as saves,
            array_agg(distinct coalesce(a.actor_email, '')) as who
       from audit_entry a
      cross join lateral jsonb_array_elements_text(a.after->'_changed') as c(part)
      where a.action = any(?) and a.created_at >= ? and a.created_at < ?
        and jsonb_typeof(a.after->'_changed') = 'array'
      group by a.action, c.part
      order by min(a.created_at), c.part`,
    [[...WATCHED_SETTINGS.map(actionOf), ...CONNECTOR_ACTIONS], since, until],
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
  return {
    old: partsOf(key, first?.before),
    now: partsOf(key, last?.after),
    cut,
    entry_id: last?.id,
  };
}

/** Where the log has the parts that are shown with their value. */
const PATHS = {
  couriers: (part: string) => ["tracking_url_templates", part],
  business: (part: string) => part.split("."),
};
/** The other values a part had in the window than at its end; "…" = too long for the log. */
async function otherValues(
  container: MedusaContainer,
  key: keyof typeof PATHS,
  part: string,
  end: unknown,
  since: Date,
  until: Date,
): Promise<Omit<Meanwhile, "saves">> {
  const { rows } = await pgOf(container).raw<{ value: unknown; total: number }>(
    `select value, count(*) over ()::int as total
       from (select case when jsonb_exists(after, '_truncated') then '"…"'::jsonb
                         else coalesce(after #> ?::text[], 'null'::jsonb) end as value,
                    max(created_at) as at
               from audit_entry
              where action = ? and created_at >= ? and created_at < ?
                and jsonb_exists(after->'_changed', ?)
              group by 1) v
      where value <> ?::jsonb
      order by at desc limit 3`,
    [PATHS[key](part), actionOf(key), since, until, part, JSON.stringify(end ?? null)],
  );
  return { values: rows.map((r) => r.value), more: (rows[0]?.total ?? 0) - rows.length };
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

/** As long as a link can be (packages/clients/src/settings.ts). */
const MAX_TEXT = 500;
const short = (text: string) => (text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT)}…` : text);
const LINK = /^[a-z][a-z\d+.-]*:\/\//i;
const NOT_SHOWN: Pair = {
  en: "the end of the link is not shown here: see the settings",
  bn: "লিংকের শেষের অংশ এখানে দেখানো হয়নি: সেটিংসে দেখুন",
};
const EMPTY: Pair = { en: "empty", bn: "ফাঁকা" };

/** A link with its website first: that is where it leads, whatever the rest looks like. */
function link(text: string, locale: keyof Pair): string {
  const cut = text.endsWith(LEFT_OUT);
  const url = cut ? text.slice(0, -LEFT_OUT.length) : text;
  let website: string;
  try {
    website = new URL(url).hostname;
  } catch {
    return short(text);
  }
  return `${website} (${short(url)}${cut ? `; ${NOT_SHOWN[locale]}` : ""})`;
}

/** "a@shop.com" → "a@shop. com": the "@" stays, so that an Owner can compare it. */
const email = (local: string, domain: string) =>
  `${unlinked(local)}@${domain.replaceAll(".", ". ")}`;

/** No app makes a link of it: it may be somebody else's. */
function shown(value: unknown, locale: keyof Pair): string {
  const label = (v: unknown) => PHONE_LABELS[String(v)]?.[locale] ?? String(v);
  const text = Array.isArray(value)
    ? value.map((p) => `${label(object(p).label)}: ${object(p).number}`).join(", ")
    : String(value ?? "");
  if (LINK.test(text)) return unlinked(link(text, locale));
  const [, local, domain] = /^([^\s@]+)@([^\s@]+)$/.exec(text) ?? [];
  if (local && domain) return email(local, domain);
  return unlinked(short(text)) || EMPTY[locale];
}
const TOO_LONG: Pair = {
  en: "changed (too long for this email: look in the settings)",
  bn: "বদলানো হয়েছে (লেখাটি এই ইমেইলের জন্য বেশি বড়: সেটিংসে দেখুন)",
};

/** How often a part was saved, and the last other values it had, the newest first. */
type Meanwhile = { saves: number; values: unknown[]; more: number };

export function fromTo(old: unknown, now: unknown, { saves, values, more }: Meanwhile): Pair {
  const pair = (text: (locale: keyof Pair) => string): Pair => ({ en: text("en"), bn: text("bn") });
  if (!same(old, now)) {
    const [from, to] = [shown(old, "en"), shown(now, "en")];
    return from === to ? TOO_LONG : pair((l) => `${shown(old, l)} → ${shown(now, l)}`);
  }
  if (values.length) {
    const between = pair((l) => values.map((v) => shown(v, l)).join("; "));
    // The end of the link may be another one now: the log leaves it out.
    const back = String(now).endsWith(LEFT_OUT)
      ? {
          en: "changed; the part shown here is now as before",
          bn: "বদলানো হয়েছে; এখানে দেখানো অংশটি এখন আগের মতোই আছে",
        }
      : { en: "changed and set back", bn: "বদলে আবার আগের মতো করা হয়েছে" };
    return {
      en: `${shown(now, "en")}: ${back.en} (saved ${saves} times). In between: ${between.en}${more ? `; and ${more} more` : ""}`,
      bn: `${shown(now, "bn")}: ${back.bn} (${saves} বার সেভ হয়েছে)। মাঝখানে ছিল: ${between.bn}${more ? `; এবং আরও ${more}টি` : ""}`,
    };
  }
  // The log has the same each time, so the change is in what it leaves out.
  return LINK.test(String(now))
    ? {
        en: `${shown(now, "en")}: only the end of the link was changed`,
        bn: `${shown(now, "bn")}: শুধু লিংকের শেষের অংশ বদলানো হয়েছে`,
      }
    : {
        en: `${shown(now, "en")}: changed and set back`,
        bn: `${shown(now, "bn")}: বদলে আবার আগের মতো করা হয়েছে`,
      };
}

/**
 * Whether an email to `to` before the save (`tellOwnersBefore`) had a change to the email service
 * that is in [since, until): the same kind of change, by the same person, saved right after it.
 */
export async function emailChangeTold(
  container: MedusaContainer,
  to: string,
  since: Date,
  until: Date,
): Promise<boolean> {
  const { rows } = await pgOf(container).raw(
    `select 1
       from audit_entry a
       join (select data->'coming' as coming from notification
              where channel = 'email' and template = ? and lower("to") = lower(?)
                and ${WENT_OUT} and jsonb_typeof(data->'coming') = 'object') n
         on a.created_at >= (n.coming->>'at')::timestamptz
        and a.created_at < (n.coming->>'at')::timestamptz + interval '1 minute'
        and a.actor_user_id is not distinct from n.coming->>'by'
        and a.after->'_changed' = n.coming->'changes'
      where a.action = 'integration.update' and a.entity_id = 'email'
        and a.created_at >= ? and a.created_at < ?
      limit 1`,
    [STAFF_SETTINGS_CHANGED, to, since, until],
  );
  return rows.length > 0;
}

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
  const of = (key: Watched) => rows.filter((r) => r.action === actionOf(key));
  const parts: SettingsChange["parts"] = [];

  // The latest change last: that is how it is now.
  const connectors = rows
    .filter((r) => CONNECTOR_ACTIONS.includes(r.action))
    .sort((a, b) => +new Date(a.last) - +new Date(b.last));
  parts.push(...connectorParts(connectors.map((r) => r.part)));

  const events = of("notifications").map(({ part: e }) => eventLabels[e] ?? { en: e, bn: e });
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
    const changed = of(key);
    if (!changed.length) continue;
    const { old, now, cut } = await startAndEnd(container, key, since, until);
    for (const { part: name, saves } of changed) {
      const courier = courierName(name) ?? name;
      parts.push({
        label:
          key === "couriers"
            ? { en: `Tracking link of ${courier}`, bn: `${courier}-এর ট্র্যাকিং লিংক` }
            : (CONTACTS[name] ?? { en: name, bn: name }),
        value: cut
          ? TOO_LONG
          : fromTo(old[name], now[name], {
              saves,
              ...(await otherValues(container, key, name, now[name], since, until)),
            }),
      });
    }
  }
  // Only how many: an Owner can look at the addresses in Settings.
  const [alerts] = of("order_alerts");
  if (alerts) {
    const { old, now } = await startAndEnd(container, "order_alerts", since, until);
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
          : alerts.saves > 1
            ? {
                en: `saved ${alerts.saves} times; now the same addresses as before`,
                bn: `${alerts.saves} বার সেভ হয়েছে; এখন আগের ঠিকানাগুলোই আছে`,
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

/**
 * Addresses that were on the order alert list at the start of [since, until) and are not at its
 * end, with the last entry in it. One that was there only in between never counts.
 */
export async function removedAddresses(container: MedusaContainer, since: Date, until: Date) {
  const { old, now, entry_id } = await startAndEnd(container, "order_alerts", since, until);
  return without(old.emails, now.emails).map((to) => ({ to, entry_id: entry_id! }));
}
