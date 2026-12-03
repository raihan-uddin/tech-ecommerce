import {
  businessSettingsSchema,
  COURIER_SLUGS,
  couriersSettingsSchema,
  orderAlertsSettingsSchema,
  taxSettingsSchema,
  type BusinessSettings,
  type ShopSettings,
} from "@technova/clients/settings";
import type { Text } from "./i18n";
import type { MyPermissions } from "./permissions";

// Business settings screen (#367). Values are validated with the same zod schemas the backend
// uses on save (`@technova/clients/settings`), so the form shows the server's own messages.

export type { BusinessSettings };
export type TaxSettings = ShopSettings["tax"];
export type OrderAlerts = ShopSettings["order_alerts"];
export type Weekday = BusinessSettings["opening_hours"][number]["day"];

/** Bangladesh week order (the weekend is Friday). */
export const WEEK: Weekday[] = ["sat", "sun", "mon", "tue", "wed", "thu", "fri"];

/** Always seven rows, in week order, keeping what is saved. */
export function fullWeek(hours: BusinessSettings["opening_hours"] | undefined) {
  return WEEK.map(
    (day) => hours?.find((h) => h.day === day) ?? { day, open: null, close: null, closed: false },
  );
}

/**
 * Value of an opening-hours time box. A native time input reports "" both when it is empty and
 * when what was typed is not a full time (e.g. "10am" with no minutes). The second is kept as ""
 * so the schema rejects it and the save is blocked, instead of saving "no opening time" (#760).
 */
export function timeInputValue(input: {
  value: string;
  validity: { badInput: boolean };
}): string | null {
  if (input.validity.badInput) return "";
  return input.value || null;
}

/** Shown under a day whose opening or closing time is not a full HH:MM time. */
export const TIME_ERROR: Text = {
  en: "Enter a full time with hours and minutes, e.g. 10:00",
  bn: "ঘণ্টা ও মিনিটসহ পুরো সময় লিখুন, যেমন ১০:০০",
};

/** Sets a value at a dotted path, copying objects and arrays on the way (form state). */
export function setPath<T>(obj: T, path: string, value: unknown): T {
  const [head, ...rest] = path.split(".");
  const key = Array.isArray(obj) ? Number(head) : head!;
  const current = (obj as Record<string | number, unknown>)[key];
  const next = rest.length ? setPath(current ?? {}, rest.join("."), value) : value;
  if (Array.isArray(obj)) return obj.map((v, i) => (i === key ? next : v)) as T;
  return { ...(obj as object), [key]: next } as T;
}

type Issue = { path: PropertyKey[]; message: string };
function issuesByPath(issues: Issue[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const i of issues) out[i.path.map(String).join(".")] ??= i.message;
  return out;
}

type Hours = BusinessSettings["opening_hours"][number];
/** A day row nobody filled in (the form shows all seven days); it is not saved. */
const blankDay = (h: Hours) => !h.closed && h.open === null && h.close === null;

/**
 * The value to save: untouched day rows are left out, because the schema needs both times for
 * an open day (#760). A day with only one time is kept, so the server refuses it too.
 */
export function businessToSave(b: BusinessSettings): BusinessSettings {
  return { ...b, opening_hours: b.opening_hours.filter((h) => !blankDay(h)) };
}

/** Field path → message, from the shared schema plus "closes after it opens". */
export function businessErrors(b: BusinessSettings): Record<string, string> {
  const r = businessSettingsSchema.safeParse(b);
  const e = r.success ? {} : issuesByPath(r.error.issues);
  // Untouched rows are dropped on save (businessToSave), so they are not errors.
  b.opening_hours?.forEach((h, i) => {
    if (!blankDay(h)) return;
    delete e[`opening_hours.${i}.open`];
    delete e[`opening_hours.${i}.close`];
  });
  b.opening_hours?.forEach((h, i) => {
    if (!h.closed && h.open && h.close && h.open >= h.close) {
      e[`opening_hours.${i}`] ??= "Closing time must be after opening time";
    }
  });
  return e;
}

export function taxErrors(t: TaxSettings): Record<string, string> {
  const r = taxSettingsSchema.safeParse(t);
  return r.success ? {} : issuesByPath(r.error.issues);
}

/** Order-alert emails typed one per line or comma-separated. */
export function parseEmails(text: string): string[] {
  return text
    .split(/[\s,;]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export function orderAlertErrors(a: OrderAlerts): string | null {
  const r = orderAlertsSettingsSchema.safeParse(a);
  return r.success ? null : (r.error.issues[0]?.message ?? "Check the email addresses");
}

/** Which parts of the screen the signed-in role sees and may change (the server enforces). */
export function settingsAccess(me: MyPermissions | undefined) {
  const has = (k: string) => !!me?.permissions.includes(k);
  const edit = has("settings.edit");
  return {
    // Content & SEO (content.publish) may read business details and edit only the highlights.
    view: has("settings.view") || has("content.publish"),
    edit,
    highlightsOnly: !edit && has("content.publish"),
    // VAT is Owner-only (lead brief, 3 Dec); Developer has settings.edit but not tax.
    tax: me?.role === "owner",
    integrations: has("integrations.keys.view_status"),
    integrationsEdit: has("integrations.keys.edit"),
  };
}

export type IntegrationField = {
  key: string;
  label: string;
  secret: boolean;
  required: boolean;
  value: string | null; // secrets arrive masked (••••1234)
};

/**
 * Body for POST /admin/integrations/:slug: changed fields only. A secret left blank is not sent,
 * so the stored key is kept (the masked value is never sent back).
 */
export function integrationBody(fields: IntegrationField[], edits: Record<string, string>) {
  const values: Record<string, string> = {};
  for (const f of fields) {
    if (!(f.key in edits)) continue;
    const v = edits[f.key]!.trim();
    if (f.secret && v === "") continue;
    if (!f.secret && v === (f.value ?? "")) continue;
    values[f.key] = v;
  }
  return Object.keys(values).length ? { values } : null;
}

export type Couriers = ShopSettings["couriers"];
export type CourierSlug = (typeof COURIER_SLUGS)[number];

/** Couriers that can have a tracking link (the server's list; "other" has no tracking page). */
export function trackableCouriers<T extends { code: string }>(couriers: T[]): T[] {
  return couriers.filter((c) => (COURIER_SLUGS as readonly string[]).includes(c.code));
}

/**
 * The `couriers` setting from the form: trimmed, and an empty box means "no link" for that
 * courier (left out of the saved value).
 */
export function couriersValue(edits: Record<string, string>): Couriers {
  const tracking_url_templates: Record<string, string> = {};
  for (const [code, raw] of Object.entries(edits)) {
    const v = raw.trim();
    if (v) tracking_url_templates[code] = v;
  }
  return { tracking_url_templates } as Couriers;
}

/** Courier code → true when its link breaks the server's rule (https, has {tracking_number}). */
export function courierErrors(value: Couriers): Record<string, true> {
  const r = couriersSettingsSchema.safeParse(value);
  const out: Record<string, true> = {};
  if (!r.success) for (const i of r.error.issues) out[String(i.path[1] ?? i.path[0])] = true;
  return out;
}
