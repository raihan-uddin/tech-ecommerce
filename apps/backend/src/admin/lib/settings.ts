import {
  COURIER_SLUGS,
  deliverySettingsSchema,
  FEE_METHOD_CODES,
  orderAlertsSettingsSchema,
  paymentRules,
  parseSetting,
  paymentsSettingsSchema,
  pricingSettingsSchema,
  quotationsSettingsSchema,
  stockSettingsSchema,
  demandSettingsSchema,
  taxSettingsSchema,
  VAT_ON_TOP_REFUSED,
  type BusinessSettings,
  type DeliverySettings,
  type ShopSettings,
} from "@technova/clients/settings";
import type { Text } from "./i18n";
import type { MyPermissions } from "./permissions";

// Business settings screen (#367). Values are validated with the same zod schemas the backend
// uses on save (`@technova/clients/settings`), so the form refuses what the server would refuse.
// The schema's messages are English keys; `issueText` gives staff the EN / বাংলা text (#773).

export type { BusinessSettings };
export type TaxSettings = ShopSettings["tax"];
export type OrderAlerts = ShopSettings["order_alerts"];
export type StockSettings = ShopSettings["stock"];
export type PricingSettings = ShopSettings["pricing"];
export type QuotationsSettings = ShopSettings["quotations"];
export type DemandSettings = ShopSettings["demand"];
export type { DeliverySettings };

/** What the server uses until the shop saves its own: in stock from 4, both forms on. */
export const STOCK_DEFAULT: StockSettings = { in_stock_min: 4, out_of_stock_listing: "last" };
/** What the server uses until the shop saves its own: the cost price is the limit (#753). */
export const PRICING_DEFAULT: PricingSettings = { min_margin_pct: 0 };
export const DEMAND_DEFAULT: DemandSettings = {
  notify_me: true,
  product_requests: true,
  waiting_count: false,
  waiting_count_min: 3,
};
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
  bn: "ঘণ্টা ও মিনিটসহ পুরো সময় লিখুন, যেমন 10:00",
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

/** The parts of a zod issue the form reads. */
export type Issue = {
  path: PropertyKey[];
  message: string;
  code?: string;
  format?: string;
  origin?: string;
  minimum?: number | bigint;
  maximum?: number | bigint;
  exact?: boolean;
};

/** Messages the shared schema sets by hand, in staff words. */
const SCHEMA_MESSAGES: Record<string, Text> = {
  "BD mobile number like 01XXXXXXXXX": {
    en: "Enter a valid mobile number (01XXXXXXXXX)",
    bn: "সঠিক মোবাইল নম্বর দিন (01XXXXXXXXX)",
  },
  "phone number": {
    en: "Enter a valid phone number (digits, spaces and dashes only)",
    bn: "সঠিক ফোন নম্বর দিন (শুধু সংখ্যা, স্পেস ও ড্যাশ)",
  },
  "link without a name before an @": {
    en: "There is an @ before the website's name, so this link may open another website. Open the right page and copy its link again.",
    bn: "ওয়েবসাইটের নামের আগে একটি @ আছে, তাই লিংকটি অন্য ওয়েবসাইট খুলতে পারে। সঠিক পেজটি খুলে তার লিংক আবার কপি করুন।",
  },
  "domain like example.com": {
    en: "Enter the domain only, like example.com",
    bn: "শুধু ডোমেইন লিখুন, যেমন example.com",
  },
  "HH:MM": TIME_ERROR,
  "HH:MM time needed when open": TIME_ERROR,
  "TIN: 12 digits": { en: "TIN must be 12 digits", bn: "TIN 12 সংখ্যার হতে হবে" },
  "BIN: 9 or 13 digits": {
    en: "BIN must be 9 or 13 digits",
    bn: "BIN 9 বা 13 সংখ্যার হতে হবে",
  },
  "at most 2 decimals": {
    en: "Use at most 2 decimals, like 1.75",
    bn: "দশমিকের পরে সর্বোচ্চ 2 ঘর, যেমন 1.75",
  },
  "only online payment methods can carry a fee": {
    en: "Only online payment methods can carry a fee",
    bn: "শুধু অনলাইন পেমেন্টে ফি রাখা যায়",
  },
  [VAT_ON_TOP_REFUSED]: {
    en: VAT_ON_TOP_REFUSED,
    bn: "দামের সাথে আলাদা করে ভ্যাট যোগ করা যায় না। “দামের মধ্যে ভ্যাট ধরা আছে” চালু করুন, অথবা হার 0 দিন।",
  },
};

export const CLOSES_BEFORE_OPENS: Text = {
  en: "Closing time must be after opening time",
  bn: "বন্ধের সময় খোলার সময়ের পরে হতে হবে",
};

/** For a rule nobody has worded yet; the save stays blocked either way. */
export const CHECK_VALUE: Text = { en: "Check this value", bn: "এই ঘরের তথ্য ঠিক করুন" };

/** A schema issue in staff words, English and বাংলা (the shared schema stays English-only). */
export function issueText(i: Issue): Text {
  const known = SCHEMA_MESSAGES[i.message];
  if (known) return known;
  if (i.code === "invalid_format" && i.format === "email") {
    return { en: "Enter a valid email address", bn: "সঠিক ইমেইল ঠিকানা দিন" };
  }
  if (i.code === "invalid_format" && i.format === "url") {
    return {
      en: "Enter the full link, starting with https://",
      bn: "পুরো লিংক দিন, https:// দিয়ে শুরু",
    };
  }
  const n = i.code === "too_small" ? i.minimum : i.code === "too_big" ? i.maximum : undefined;
  if (n === undefined) return CHECK_VALUE;
  if (i.origin === "string") {
    if (i.exact) return { en: `Must be exactly ${n} letters`, bn: `ঠিক ${n} অক্ষরের হতে হবে` };
    return i.code === "too_small"
      ? { en: "This field is required", bn: "এই ঘরটি পূরণ করুন" }
      : { en: `Too long: use up to ${n} characters`, bn: `বেশি লম্বা: সর্বোচ্চ ${n} অক্ষর লিখুন` };
  }
  if (i.origin === "number") {
    return i.code === "too_small"
      ? { en: `Must be ${n} or more`, bn: `${n} বা তার বেশি হতে হবে` }
      : { en: `Must be ${n} or less`, bn: `${n} বা তার কম হতে হবে` };
  }
  if (i.origin === "array" && i.code === "too_big") {
    return { en: `No more than ${n} allowed`, bn: `সর্বোচ্চ ${n}টি দেওয়া যায়` };
  }
  return CHECK_VALUE;
}

function issuesByPath(issues: Issue[]): Record<string, Text> {
  const out: Record<string, Text> = {};
  for (const i of issues) out[i.path.map(String).join(".")] ??= issueText(i);
  return out;
}

type Hours = BusinessSettings["opening_hours"][number];
/**
 * A day row nobody filled in (the form shows all seven days); it is not saved, so the shop does
 * not list that day at all. The form says so under the row (issue 2141).
 */
export const blankDay = (h: Hours) => !h.closed && h.open === null && h.close === null;

type AddressText = BusinessSettings["address"]["en"];

/**
 * The address in one line, as the shop writes it: shop, floor, building, street, area, city
 * (storefront `addressLine`). The form shows it under the boxes (issue 2141).
 */
export function addressPreview(a: AddressText | undefined): string {
  return [a?.shop, a?.floor, a?.building, a?.street, a?.area, a?.city]
    .map((p) => p?.trim())
    .filter(Boolean)
    .join(", ");
}

/**
 * What Shop, Floor and Building say that Street already says (whole words, any capitals): the
 * shop would print it twice. A new shop's Street holds the whole address from the installation.
 */
export function repeatedInStreet(a: AddressText | undefined): string[] {
  const street = a?.street?.trim().toLowerCase() ?? "";
  // Marks too: a Bangla vowel sign belongs to its word ("তল" is not in "তলা").
  const edge = "[^\\p{L}\\p{M}\\p{N}]";
  return [a?.shop, a?.floor, a?.building]
    .map((p) => p?.trim() ?? "")
    .filter((p) => {
      if (!p || !street) return false;
      const text = p.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      return new RegExp(`(^|${edge})${text}(${edge}|$)`, "u").test(street);
    });
}

/**
 * The value to save: untouched day rows are left out, because the schema needs both times for
 * an open day (#760). A day with only one time is kept, so the server refuses it too.
 */
export function businessToSave(b: BusinessSettings): BusinessSettings {
  return { ...b, opening_hours: b.opening_hours.filter((h) => !blankDay(h)) };
}

/**
 * Field path → message, from the shared schema plus "closes after it opens". A link that is as
 * it was `saved` is no error, as on the server.
 */
export function businessErrors(
  b: BusinessSettings,
  saved?: BusinessSettings,
): Record<string, Text> {
  const r = parseSetting("business", b, saved);
  const e = r.success ? {} : issuesByPath(r.error.issues);
  // Untouched rows are dropped on save (businessToSave), so they are not errors.
  b.opening_hours?.forEach((h, i) => {
    if (!blankDay(h)) return;
    delete e[`opening_hours.${i}.open`];
    delete e[`opening_hours.${i}.close`];
  });
  b.opening_hours?.forEach((h, i) => {
    if (!h.closed && h.open && h.close && h.open >= h.close) {
      e[`opening_hours.${i}`] ??= CLOSES_BEFORE_OPENS;
    }
  });
  return e;
}

export function taxErrors(t: TaxSettings): Record<string, Text> {
  const r = taxSettingsSchema.safeParse(t);
  return r.success ? {} : issuesByPath(r.error.issues);
}

/** A saved rate with prices without VAT: refused since issue 2122, but a shop may still have it. */
export const vatOnTopSaved = (saved: TaxSettings | undefined) =>
  !!saved && saved.vat_rate_pct > 0 && !saved.prices_include_tax;

export function stockErrors(s: StockSettings): Record<string, Text> {
  const r = stockSettingsSchema.safeParse(s);
  return r.success ? {} : issuesByPath(r.error.issues);
}

export function demandErrors(s: DemandSettings): Record<string, Text> {
  const r = demandSettingsSchema.safeParse(s);
  return r.success ? {} : issuesByPath(r.error.issues);
}

export function pricingErrors(s: PricingSettings): Record<string, Text> {
  const r = pricingSettingsSchema.safeParse(s);
  return r.success ? {} : issuesByPath(r.error.issues);
}

/** Quotation share links (issue 1786): an empty field is null = off; otherwise the days typed. */
export function linkDaysValue(text: string): QuotationsSettings {
  return { link_days: text.trim() === "" ? null : Number(text) };
}

export function quotationsErrors(s: QuotationsSettings): Record<string, Text> {
  const r = quotationsSettingsSchema.safeParse(s);
  return r.success ? {} : issuesByPath(r.error.issues);
}

/** Free delivery (issue 964): an empty field is null = off; otherwise the number typed. */
export function freeOverValue(text: string): DeliverySettings {
  return { free_over: text.trim() === "" ? null : Number(text) };
}

export function deliveryErrors(d: DeliverySettings): Record<string, Text> {
  const r = deliverySettingsSchema.safeParse(d);
  return r.success ? {} : issuesByPath(r.error.issues);
}

export type PaymentsSettings = ShopSettings["payments"];
export type PaymentRule = PaymentsSettings["methods"][number];

/** Admin → Payments (#494): every method, saved ones in their order, then the rest. */
export const paymentsValue = (saved: PaymentsSettings | null | undefined): PaymentsSettings => ({
  methods: paymentRules(saved),
  pickup_hold_hours: saved?.pickup_hold_hours ?? null,
});

export function paymentsErrors(p: PaymentsSettings): Record<string, Text> {
  const r = paymentsSettingsSchema.safeParse(p);
  return r.success ? {} : issuesByPath(r.error.issues);
}

/** The methods with a customer fee field (issue 494): the online gateways. */
export const hasFee = (code: string) => (FEE_METHOD_CODES as readonly string[]).includes(code);

/** The fee percent field: empty = no fee (0); anything else the number typed. */
export const feeValue = (text: string): number => (text.trim() === "" ? 0 : Number(text));

/** A taka limit field: empty = no limit (null); anything else the number typed. */
export const limitValue = (text: string): number | null =>
  text.trim() === "" ? null : Number(text);

/** The list with the method at `i` moved one place up (-1) or down (+1). */
export function moveMethod<T>(list: T[], i: number, by: -1 | 1): T[] {
  const j = i + by;
  if (j < 0 || j >= list.length) return list;
  const next = [...list];
  [next[i], next[j]] = [next[j]!, next[i]!];
  return next;
}

/** The three states for a threshold, in staff words (shown under the field). */
export function thresholdHelp(min: number): Text {
  return min > 1
    ? {
        en: `${min} or more: In stock. 1 to ${min - 1}: Low stock. 0: Out of stock.`,
        bn: `${min} বা তার বেশি: স্টকে আছে। 1 থেকে ${min - 1}: স্টক সীমিত। 0: স্টকে নেই।`,
      }
    : {
        en: "1 or more: In stock. 0: Out of stock. Nothing shows as Low stock.",
        bn: "1 বা তার বেশি: স্টকে আছে। 0: স্টকে নেই। কোনো পণ্য স্টক সীমিত দেখাবে না।",
      };
}

/** Order-alert emails typed one per line or comma-separated. */
export function parseEmails(text: string): string[] {
  return text
    .split(/[\s,;]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export function orderAlertErrors(a: OrderAlerts): Text | null {
  const r = orderAlertsSettingsSchema.safeParse(a);
  return r.success ? null : issueText(r.error.issues[0]!);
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
    // The minimum margin: read-only for everyone else.
    pricing: me?.role === "owner",
    // The addresses that get the order emails: the same.
    orderAlerts: me?.role === "owner",
    // The couriers' tracking links: the same.
    couriers: me?.role === "owner",
    integrations: has("integrations.keys.view_status"),
    integrationsEdit: has("integrations.keys.edit"),
  };
}

/** True when this card needs a permission the role does not have: shown read-only, with the reason. */
export function integrationLocked(
  me: MyPermissions | undefined,
  item: { edit_requires?: string | null },
): boolean {
  return !!item.edit_requires && !me?.permissions.includes(item.edit_requires);
}

/** Names for the values of fixed-list integration fields (the server sends the values). */
const OPTION_NAMES: Record<string, { en: string; bn: string }> = {
  off: { en: "Off (book by hand)", bn: "বন্ধ (হাতে বুকিং)" },
  sandbox: { en: "Sandbox (test, nothing is sent)", bn: "স্যান্ডবক্স (শুধু টেস্ট, আসল কিছু হয় না)" },
  live: { en: "Live", bn: "লাইভ" },
  // Payment and courier cards say what a test does; the email wording above does not fit them.
  "payments.mode.sandbox": {
    en: "Sandbox (test payments, no real money)",
    bn: "স্যান্ডবক্স (টেস্ট পেমেন্ট, আসল টাকা কাটে না)",
  },
  "couriers.mode.sandbox": {
    en: "Sandbox (test bookings, no real parcels)",
    bn: "স্যান্ডবক্স (টেস্ট বুকিং, আসল পার্সেল যায় না)",
  },
  // A payment gateway's checkout switch (field `enabled`): a name for one field's value wins.
  "enabled.off": { en: "Off (hidden at checkout)", bn: "বন্ধ (চেকআউটে দেখাবে না)" },
  "enabled.on": { en: "On (shown at checkout)", bn: "চালু (চেকআউটে দেখাবে)" },
  // Who sends a refund that staff approved (field `refund_api`).
  "refund_api.off": { en: "Off (staff send it)", bn: "বন্ধ (স্টাফ নিজে পাঠান)" },
  "refund_api.on": { en: "On (the shop sends it)", bn: "চালু (শপ পাঠায়)" },
};
/** The name of a field's value: this card's kind and field first, then the field, then the value. */
export function optionName(category: string | undefined, field: string, value: string) {
  return (
    (category ? OPTION_NAMES[`${category}.${field}.${value}`] : undefined) ??
    OPTION_NAMES[`${field}.${value}`] ??
    OPTION_NAMES[value]
  );
}

export type IntegrationField = {
  key: string;
  label: string;
  /** Missing from a server older than this screen: the English label is shown. */
  label_bn?: string;
  secret: boolean;
  required: boolean;
  value: string | null; // secrets arrive masked (••••1234)
  /** The allowed values when the server accepts only a fixed list (shown as a select). */
  options?: string[] | null;
  /** Whether a saved key can be removed now (the server decides); null when none is saved. */
  removal?: "ok" | "switch_off" | "in_use" | null;
};

/** What stops when a key or box the connection needs is gone, by kind of connection. */
const REMOVAL_STOPS: Record<string, Text> = {
  payments: {
    en: "Check the merchant panel first: a payment from a changed cart, or a very late one, is not seen here. Without this key or ID, payments already started with this gateway can no longer be confirmed. If refunds are sent through this connection, that stops too; refunds from the merchant panel still work.",
    bn: "আগে মার্চেন্ট প্যানেল দেখুন: বদলানো কার্টের পেমেন্ট বা অনেক দেরিতে করা পেমেন্ট এখানে ধরা পড়ে না। এই কী বা আইডি ছাড়া এই গেটওয়েতে শুরু হওয়া পেমেন্ট আর নিশ্চিত করা যাবে না। এই সংযোগ দিয়ে রিফান্ড পাঠানো হলে সেটিও বন্ধ হবে; মার্চেন্ট প্যানেল থেকে রিফান্ড করা যাবে।",
  },
  couriers: {
    en: "Booking and parcel updates through this courier stop until this is filled in again. Booking by hand still works.",
    bn: "আবার পূরণ না করা পর্যন্ত এই কুরিয়ারে বুকিং ও পার্সেলের আপডেট বন্ধ থাকবে। হাতে বুকিং করা যাবে।",
  },
  messaging: {
    en: "The shop sends no email, password resets included, until this is filled in again.",
    bn: "আবার পূরণ না করা পর্যন্ত দোকান থেকে কোনো ইমেইল যাবে না, পাসওয়ার্ড রিসেটও না।",
  },
  security: {
    en: "New staff are no longer let through to the admin automatically, and people who leave are no longer taken out, until this is filled in again.",
    bn: "আবার পূরণ না করা পর্যন্ত নতুন স্টাফ নিজে থেকে অ্যাডমিনে ঢোকার অনুমতি পাবেন না, আর যারা চলে যান তাদের অনুমতিও নিজে থেকে বাতিল হবে না।",
  },
  analytics: {
    en: "Its numbers are no longer updated until this is filled in again.",
    bn: "আবার পূরণ না করা পর্যন্ত এর সংখ্যাগুলো আর আপডেট হবে না।",
  },
};

const stopsText = (category: string | undefined): Text =>
  REMOVAL_STOPS[category ?? ""] ?? {
    en: "This connection stops working until it is filled in again.",
    bn: "আবার পূরণ না করা পর্যন্ত এই সংযোগ কাজ করবে না।",
  };

/**
 * The confirm box before a save that empties a required box of a working connection (its sender
 * email, for example), which stops it as removing a key does. Null when nothing stops.
 */
export function clearingText(
  item: { name: string; category?: string; configured: boolean; fields: IntegrationField[] },
  values: Record<string, string>,
): { title: Text; description: Text } | null {
  const cleared = item.fields.filter((f) => f.required && f.value && values[f.key] === "");
  if (!item.configured || !cleared.length) return null;
  const names = (label: (f: IntegrationField) => string) =>
    cleared.map((f) => `"${label(f)}"`).join(", ");
  return {
    title: {
      en: `${item.name}: save without ${names((f) => f.label)}?`,
      bn: `${item.name}: ${names((f) => f.label_bn ?? f.label)} ছাড়া সেভ করবেন?`,
    },
    description: stopsText(item.category),
  };
}

/**
 * Whether shoppers are offered this gateway in its test mode now. Read from the saved card, never
 * from what is picked and not saved yet: checkout follows what is saved.
 */
export function testModeAtCheckout(item: {
  category?: string;
  configured: boolean;
  fields: IntegrationField[];
}): boolean {
  const saved = (key: string) => item.fields.find((f) => f.key === key)?.value;
  return (
    item.category === "payments" &&
    item.configured &&
    saved("enabled") === "on" &&
    saved("mode") === "sandbox"
  );
}

/** The confirm box for removing a key: which key, what stops working, and what to do outside. */
export function keyRemovalText(
  item: { name: string; category?: string },
  field: IntegrationField,
): { title: Text; description: Text } {
  const stops: Text = field.required
    ? stopsText(item.category)
    : {
        en: "This key is optional: the connection keeps working without it, as the label of the box says.",
        bn: "এই কী আবশ্যক নয়: ঘরের লেবেলে যেমন লেখা আছে, এটি ছাড়াও সংযোগটি কাজ করবে।",
      };
  return {
    title: {
      en: `${item.name}: remove "${field.label}"?`,
      bn: `${item.name}: "${field.label_bn ?? field.label}" মুছবেন?`,
    },
    description: {
      en: `${stops.en} The saved key is deleted here and cannot be brought back. Cancel the key at the provider too: there it stays valid until you do.`,
      bn: `${stops.bn} সেভ করা কী এখান থেকে মুছে যাবে, আর ফেরত আনা যাবে না। প্রোভাইডারের কাছেও কী-টি বাতিল করুন: না করলে সেখানে এটি চালু থাকবে।`,
    },
  };
}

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
  if (!Object.keys(values).length) return null;
  // A field with one allowed value (the card's provider) is never typed: it goes with the save.
  for (const f of fields) {
    if (f.options?.length === 1 && f.value !== f.options[0]) values[f.key] = f.options[0]!;
  }
  return { values };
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

const COURIER_LINK: Text = {
  en: "Use an https link that contains {tracking_number}.",
  bn: "https লিংক দিন, যার মধ্যে {tracking_number} আছে।",
};

/** Courier code → what is wrong with its link by the server's rule. */
export function courierErrors(value: Couriers, saved?: Couriers): Record<string, Text> {
  const r = parseSetting("couriers", value, saved);
  const out: Record<string, Text> = {};
  for (const i of r.success ? [] : r.error.issues) {
    const own = SCHEMA_MESSAGES[i.message] ?? (i.code === "too_big" ? issueText(i) : undefined);
    out[String(i.path[1] ?? i.path[0])] ??= own ?? COURIER_LINK;
  }
  return out;
}
