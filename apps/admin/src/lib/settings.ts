import { DEFAULT_BUILDER_SETTINGS, type BuilderSettings } from "@technova/clients/builder";
import { builderSettingsSchema, MAX_BANDS } from "@technova/clients/builder-settings";
import { businessSettingsSchema } from "@technova/clients/settings";
import { SETTINGS } from "./messages.ts";

// Settings (issues 469, 472, 478): the section list, and the forms of the cards built here. Each
// card edits part of one setting (`GET|POST /admin/settings/:key`); the server validates the whole
// value again and decides who may save it. Kept free of React so it is tested in node.

type Rights = ReadonlySet<string>;

export type SectionId = "store" | "installation";

/** A section: built here (`id`), or the old admin's page for it (`old`). */
export type Section = {
  key: string;
  label: string;
  description: string;
  /** Shown to a role with any of these rights; the server decides what it may do there. */
  any: readonly string[];
} & ({ id: SectionId; old?: undefined } | { id?: undefined; old: string });

const S = SETTINGS.sections;

export const SECTIONS: readonly Section[] = [
  { key: "store", id: "store", ...S.store, any: ["settings.view", "content.publish"] },
  {
    key: "installation",
    id: "installation",
    ...S.installation,
    any: ["settings.view", "builder.edit"],
  },
  {
    key: "address",
    old: "/settings/business",
    ...S.address,
    any: ["settings.view", "content.publish"],
  },
  { key: "shop", old: "/settings/business", ...S.shop, any: ["settings.view"] },
  {
    key: "notifications",
    old: "/settings/notifications",
    ...S.notifications,
    any: ["settings.view"],
  },
  { key: "theme", old: "/settings/theme", ...S.theme, any: ["theme.view"] },
  { key: "builder", old: "/builder-rules", ...S.builder, any: ["settings.view", "builder.edit"] },
  {
    key: "staff",
    old: "/settings/staff-roles",
    ...S.staff,
    any: ["staff.manage", "staff.invite_limited"],
  },
  { key: "activity", old: "/settings/activity-log", ...S.activity, any: ["audit.view"] },
  { key: "system", old: "/settings/system-status", ...S.system, any: ["settings.view"] },
];

/** The sections this role sees; an old-admin page its menu hides is left out, as on the rail. */
export function visibleSections(has: Rights, hidden: readonly string[] = []): Section[] {
  return SECTIONS.filter(
    (s) => s.any.some((right) => has.has(right)) && !(s.old && hidden.includes(s.old)),
  );
}

/** The first section built here among these. */
export function firstSection(sections: readonly Section[]): SectionId | null {
  return sections.find((s) => s.id)?.id ?? null;
}

// --- Store details -----------------------------------------------------------------------------

/** The business setting as the API sends it; only the fields these cards edit are typed. */
export type Business = Record<string, unknown>;

export type BusinessField = {
  /** Dot path in the setting: `trading_name.en`. */
  path: string;
  label: string;
  /** Empty is saved as null (the schema's nullable fields). */
  optional?: boolean;
  type?: "email" | "tel";
  /** What to do when the schema refuses it. */
  fix: string;
};

const F = SETTINGS.store.fields;

export const STORE_CARDS = {
  names: [
    { path: "trading_name.en", ...F.tradingEn },
    { path: "trading_name.bn", ...F.tradingBn },
    { path: "legal_name", ...F.legalName },
    { path: "short_name", ...F.shortName },
    { path: "tagline.en", ...F.taglineEn },
    { path: "tagline.bn", ...F.taglineBn },
  ],
  contact: [
    { path: "hotline", type: "tel", ...F.hotline },
    { path: "whatsapp", type: "tel", optional: true, ...F.whatsapp },
    { path: "emails.info", type: "email", optional: true, ...F.emailInfo },
    { path: "emails.sales", type: "email", optional: true, ...F.emailSales },
    { path: "emails.support", type: "email", optional: true, ...F.emailSupport },
  ],
  legal: [
    { path: "legal.trade_licence", optional: true, ...F.tradeLicence },
    { path: "legal.tin", optional: true, ...F.tin },
    { path: "legal.bin", optional: true, ...F.bin },
    { path: "legal.dbid", optional: true, ...F.dbid },
  ],
} as const satisfies Record<string, readonly BusinessField[]>;

export type StoreCard = keyof typeof STORE_CARDS;
export type Form = Record<string, string>;

function read(value: unknown, path: string): unknown {
  return path
    .split(".")
    .reduce<unknown>(
      (at, k) => (at && typeof at === "object" ? (at as Business)[k] : undefined),
      value,
    );
}

function write(value: Business, path: string, next: unknown): Business {
  const [head, ...rest] = path.split(".") as [string, ...string[]];
  if (!rest.length) return { ...value, [head]: next };
  const inner = (value[head] && typeof value[head] === "object" ? value[head] : {}) as Business;
  return { ...value, [head]: write(inner, rest.join("."), next) };
}

/** What the card's boxes show: every field as text, a missing one as empty. */
export function formOf(value: Business | null, fields: readonly BusinessField[]): Form {
  return Object.fromEntries(
    fields.map((f) => {
      const v = read(value, f.path);
      return [f.path, typeof v === "string" ? v : ""];
    }),
  );
}

/** The whole setting with this card's boxes in it, as it is sent. */
export function withForm(value: Business, fields: readonly BusinessField[], form: Form): Business {
  return fields.reduce((at, f) => {
    const text = (form[f.path] ?? "").trim();
    return write(at, f.path, f.optional && text === "" ? null : text);
  }, value);
}

/** This card's boxes the shared schema refuses, with what to do, by path. */
export function storeErrors(
  value: Business,
  fields: readonly BusinessField[],
  form: Form,
): Record<string, string> {
  const check = businessSettingsSchema.safeParse(withForm(value, fields, form));
  if (check.success) return {};
  const out: Record<string, string> = {};
  for (const issue of check.error.issues) {
    const at = issue.path.join(".");
    const field = fields.find((f) => f.path === at);
    if (field) out[field.path] ??= field.fix;
  }
  return out;
}

// --- Installation prices -----------------------------------------------------------------------

export type Pricing = "bands" | "phone";
export type InstallationForm = {
  pricing: Pricing;
  bands: { up_to: string; price: string }[];
  above: string;
};
type Installation = BuilderSettings["installation"];

/**
 * The Builder rules to start from: the saved ones over the defaults (a value saved before a field
 * existed has none). A saved value without its own pricing takes the shop's preset.
 */
export function builderOf(saved: BuilderSettings | null, preset: Pricing): BuilderSettings {
  const base = { ...structuredClone(DEFAULT_BUILDER_SETTINGS), ...(saved ?? {}) };
  const pricing = (saved?.installation?.pricing as Pricing | undefined) ?? preset;
  return { ...base, installation: { ...base.installation, pricing } };
}

export function installationFormOf(value: BuilderSettings): InstallationForm {
  const i = value.installation;
  return {
    pricing: (i.pricing ?? "bands") as Pricing,
    bands: i.bands.map((b) => ({ up_to: String(b.up_to), price: String(b.price) })),
    above: String(i.above_15ft_per_camera),
  };
}

/** Whole taka as typed: digits only, commas and spaces allowed; anything else is not a number. */
function taka(text: string): number {
  const clean = text.replace(/[,\s]/g, "");
  return /^\d{1,9}$/.test(clean) ? Number(clean) : Number.NaN;
}

export function installationOf(form: InstallationForm): Installation {
  return {
    pricing: form.pricing,
    bands: form.bands.map((b) => ({ up_to: taka(b.up_to), price: taka(b.price) })),
    above_15ft_per_camera: taka(form.above),
  };
}

/** `bands.0.up_to`, `above` and `bands` (the order) with what to do. */
export function installationErrors(form: InstallationForm): Record<string, string> {
  const E = SETTINGS.installation.errors;
  const out: Record<string, string> = {};
  const value = installationOf(form);
  value.bands.forEach((b, i) => {
    if (!(b.up_to >= 1)) out[`bands.${i}.up_to`] = E.upTo;
    if (!(b.price >= 0)) out[`bands.${i}.price`] = E.price;
    const before = value.bands[i - 1];
    if (before && b.up_to >= 1 && !(b.up_to > before.up_to)) out[`bands.${i}.up_to`] = E.order;
  });
  if (!(value.above_15ft_per_camera >= 0)) out.above = E.price;
  if (Object.keys(out).length) return out;
  // The shared schema has the last word (most bands, upper limits).
  const check = builderSettingsSchema.shape.installation.safeParse(value);
  return check.success ? {} : { bands: E.other };
}

/** A new band after the last one: 30,000 more, at the last band's price. */
export function addBand(form: InstallationForm): InstallationForm {
  if (form.bands.length >= MAX_BANDS) return form;
  const last = installationOf(form).bands.at(-1);
  const upTo = Number.isFinite(last?.up_to) ? last!.up_to + 30_000 : 30_000;
  const price = Number.isFinite(last?.price) ? last!.price : 0;
  return { ...form, bands: [...form.bands, { up_to: String(upTo), price: String(price) }] };
}

export const canAddBand = (form: InstallationForm) => form.bands.length < MAX_BANDS;

/** "Up to ৳15,000", "৳15,001 – ৳30,000": the range band `i` covers, or null while not a number. */
export function bandRange(form: InstallationForm, i: number): string | null {
  const bands = installationOf(form).bands;
  const upTo = bands[i]?.up_to;
  if (!Number.isFinite(upTo)) return null;
  if (i === 0) return SETTINGS.installation.upTo(money(upTo!));
  const from = bands[i - 1]!.up_to;
  return Number.isFinite(from) ? `${money(from + 1)} – ${money(upTo!)}` : null;
}

/** Above the last band: a quote after a site survey. */
export function aboveLast(form: InstallationForm): string | null {
  const last = installationOf(form).bands.at(-1)?.up_to;
  return last !== undefined && Number.isFinite(last)
    ? SETTINGS.installation.above(money(last))
    : null;
}

const money = (n: number) => `৳${n.toLocaleString("en-IN")}`;
