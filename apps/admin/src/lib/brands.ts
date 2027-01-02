import { brandContentSchema, CONTENT_LIMITS, CONTENT_MESSAGES } from "@technova/clients/content";
import { BRANDS } from "./messages.ts";

/**
 * Catalogue → Brands (issue 394): what is in the list's URL, and the forms of one brand, ported
 * from the old admin's brand page. The brand itself is saved through `POST /admin/brands/:id`, the
 * texts of its page through `/content`; both decide everything again on the server (rights, the
 * same schema, the activity log). Only changed keys are sent. Free of React, so it is tested in node.
 */

export type Pair = { en: string; bn: string };
export type Brand = {
  id: string;
  name: string;
  handle: string;
  logo_url: string | null;
  website: string | null;
  is_active: boolean;
  rank: number;
  description: Pair | null;
  content: Record<string, unknown> | null;
  /** How many products have it. Missing from a server older than this screen. */
  product_count?: number;
  /** One brand only: what a save says it starts from. */
  updated_at?: string;
};

// --- The list ---

export const PAGE_SIZE = 50;
export type ListParams = { q: string; page: number };

export function parseParams(search: URLSearchParams): ListParams {
  const page = Number(search.get("page"));
  return {
    q: (search.get("q") ?? "").trim().slice(0, 100),
    page: Number.isInteger(page) && page > 1 && page <= 10_000 ? page : 1,
  };
}

export function toSearch({ q, page }: ListParams): string {
  const out = new URLSearchParams();
  if (q) out.set("q", q);
  if (page > 1) out.set("page", String(page));
  return out.toString();
}

export function listPath({ q, page }: ListParams): `/admin/${string}` {
  const out = new URLSearchParams({
    limit: String(PAGE_SIZE),
    offset: String((page - 1) * PAGE_SIZE),
  });
  if (q) out.set("q", q);
  return `/admin/brands?${out.toString()}`;
}

/** The products list showing this brand's products. */
export const productsHref = (brandId: string) => `/catalogue?brand=${brandId}`;

// --- What a role may do (apps/backend/src/lib/rbac/route-table.ts decides) ---

export type BrandRights = { edit: boolean; text: boolean };

export function brandRights(has: ReadonlySet<string>): BrandRights {
  const edit = has.has("catalogue.edit");
  return {
    edit,
    text: edit || (has.has("catalogue.edit_content") && has.has("content.publish")),
  };
}

// --- The brand itself ---

export type DetailsForm = {
  name: string;
  handle: string;
  logo_url: string;
  website: string;
  rank: string;
  is_active: boolean;
};

export function detailsOf(brand: Brand | null): DetailsForm {
  return {
    name: brand?.name ?? "",
    handle: brand?.handle ?? "",
    logo_url: brand?.logo_url ?? "",
    website: brand?.website ?? "",
    rank: String(brand?.rank ?? 0),
    is_active: brand?.is_active ?? true,
  };
}

/** The address the server makes from a name when none is given (`toHandle`, brands/validators.ts). */
export function handleFrom(name: string): string {
  return name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

// The limits of brands/validators.ts.
export const NAME_MAX = 100;
const HANDLE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const RANK_MAX = 1_000_000;

function isWebsite(value: string): boolean {
  return /^https?:\/\//i.test(value) && value.length <= 500 && URL.canParse(value);
}

export type DetailsErrors = Partial<Record<"name" | "handle" | "website" | "rank", string>>;

/** What the server would refuse in these fields, in words. */
export function detailsErrors(form: DetailsForm): DetailsErrors {
  const E = BRANDS.details.errors;
  const out: DetailsErrors = {};
  const name = form.name.trim();
  const handle = form.handle.trim();
  const website = form.website.trim();
  const rank = form.rank.trim();
  if (!name) out.name = E.name;
  else if (name.length > NAME_MAX) out.name = E.name_long(NAME_MAX);
  if (!HANDLE.test(handle) || handle.length > 100) out.handle = E.handle;
  if (website && !isWebsite(website)) out.website = E.website;
  if (!/^\d{1,7}$/.test(rank) || Number(rank) > RANK_MAX) out.rank = E.rank;
  return out;
}

const detailsBody = (form: DetailsForm) => ({
  name: form.name.trim(),
  handle: form.handle.trim(),
  logo_url: form.logo_url || null,
  website: form.website.trim() || null,
  rank: Number(form.rank.trim()),
  is_active: form.is_active,
});

export const newBrandBody = detailsBody;

/** The keys that changed, as the server takes them. */
export function detailsChanges(
  saved: DetailsForm,
  form: DetailsForm,
): Partial<ReturnType<typeof detailsBody>> {
  return changed(detailsBody(saved), detailsBody(form));
}

/** The server's refusal of a name or address another brand has (workflows/brand/brand-admin.ts). */
export const isTaken = (detail: string | null) =>
  /already has this name or handle/i.test(detail ?? "");

// --- The texts of the brand's page ---

export const LIMITS = CONTENT_LIMITS;
export type Faq = { q: Pair; a: Pair };
export type Series = { label: Pair; href: string };

export type TextForm = {
  description: Pair;
  bottom_heading: Pair;
  bottom_text: Pair;
  faqs: Faq[];
  official_partner: boolean;
  genuine: boolean;
  series: Series[];
  best_sellers: string[];
  seo_title: string;
  seo_title_bn: string;
  seo_description: string;
  seo_description_bn: string;
  og_image: string;
};
export type TextKey = keyof TextForm;

/** Each card saves only its own keys. */
export const TEXT_CARDS = {
  intro: ["description"],
  bottom: ["bottom_heading", "bottom_text"],
  faqs: ["faqs"],
  badges: ["official_partner", "genuine"],
  series: ["series"],
  best: ["best_sellers"],
  seo: ["seo_title", "seo_title_bn", "seo_description", "seo_description_bn", "og_image"],
} as const satisfies Record<string, readonly TextKey[]>;
export type TextCard = keyof typeof TEXT_CARDS;

const str = (v: unknown) => (typeof v === "string" ? v : "");
const obj = (v: unknown) => (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
const pair = (v: unknown): Pair => ({ en: str(obj(v).en), bn: str(obj(v).bn) });
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

const noPair = (): Pair => ({ en: "", bn: "" });
export const emptyFaq = (): Faq => ({ q: noPair(), a: noPair() });
export const emptySeries = (): Series => ({ label: noPair(), href: "" });
/** A row nobody filled in: it is not sent. */
const blank = (...texts: string[]) => texts.every((t) => !t.trim());
const blankFaq = (f: Faq) => blank(f.q.en, f.q.bn, f.a.en, f.a.bn);
const blankSeries = (s: Series) => blank(s.label.en, s.label.bn, s.href);

export function textsOf(brand: Pick<Brand, "description" | "content">): TextForm {
  const c = brand.content ?? {};
  return {
    description: pair(brand.description),
    bottom_heading: pair(c.bottom_heading),
    bottom_text: pair(c.bottom_text),
    faqs: list(c.faqs)
      .map((f) => ({ q: pair(obj(f).q), a: pair(obj(f).a) }))
      .filter((f) => !blankFaq(f)),
    official_partner: c.official_partner === true,
    genuine: c.genuine === true,
    series: list(c.series)
      .map((s) => ({ label: pair(obj(s).label), href: str(obj(s).href) }))
      .filter((s) => !blankSeries(s)),
    best_sellers: list(c.best_sellers).filter((h): h is string => typeof h === "string"),
    seo_title: str(c.seo_title),
    seo_title_bn: str(c.seo_title_bn),
    seo_description: str(c.seo_description),
    seo_description_bn: str(c.seo_description_bn),
    og_image: str(c.og_image),
  };
}

const trimmed = (v: unknown): unknown =>
  typeof v === "string"
    ? v.trim()
    : Array.isArray(v)
      ? v.map(trimmed)
      : v && typeof v === "object"
        ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, trimmed(x)]))
        : v;

const sent = (form: TextForm) =>
  trimmed({
    ...form,
    faqs: form.faqs.filter((f) => !blankFaq(f)),
    series: form.series.filter((s) => !blankSeries(s)),
  }) as TextForm;

/** What one card's save sends: its changed keys. The heading and its text always go together. */
export function textChanges(card: TextCard, saved: TextForm, form: TextForm): Partial<TextForm> {
  const keys: readonly string[] = TEXT_CARDS[card];
  const now = sent(form);
  const patch = Object.fromEntries(
    Object.entries(changed(sent(saved), now)).filter(([key]) => keys.includes(key)),
  ) as Partial<TextForm>;
  if (card === "bottom" && Object.keys(patch).length) {
    return { bottom_heading: now.bottom_heading, bottom_text: now.bottom_text };
  }
  return patch;
}

/**
 * Field path ("seo_title", "faqs.0.a.en") → what is wrong, for a patch the server would refuse.
 * Rows are numbered as they are on the screen: blank ones, which are not sent, count.
 */
export function textErrors(patch: Partial<TextForm>, form: TextForm): Record<string, string> {
  if (!Object.keys(patch).length) return {};
  const result = brandContentSchema.safeParse(patch);
  if (result.success) return {};
  const shown = { faqs: placesOf(form.faqs, blankFaq), series: placesOf(form.series, blankSeries) };
  const out: Record<string, string> = {};
  for (const issue of result.error.issues) {
    const [key, row, ...rest] = issue.path.map(String);
    const places = key === "faqs" || key === "series" ? shown[key] : null;
    const path = [key, ...(row === undefined ? [] : [places ? places[Number(row)] : row]), ...rest];
    out[path.join(".")] ??= problem(issue);
  }
  return out;
}

const placesOf = <T>(rows: readonly T[], isBlank: (row: T) => boolean) =>
  rows.flatMap((row, i) => (isBlank(row) ? [] : [i]));

function problem(issue: { code: string; message: string; maximum?: unknown; origin?: string }) {
  const P = BRANDS.problems;
  if (issue.code === "too_big") {
    const max = Number(issue.maximum);
    return issue.origin === "array" ? P.too_many(max) : P.too_long(max);
  }
  const M = CONTENT_MESSAGES;
  const words: Record<string, string> = {
    [M.no_html]: P.html,
    [M.both]: P.both,
    [M.og_image]: P.og_image,
    [M.series_link]: P.series_link,
    [M.series_label]: P.series_label,
  };
  return words[issue.message] ?? P.check;
}

/** The brand after a text save: the answer's `content` holds the keys sent, null for a cleared one. */
export function withContent(
  brand: Brand,
  answer: { content: Record<string, unknown>; updated_at?: string },
): Brand {
  const { description, ...content } = answer.content;
  return {
    ...brand,
    content: { ...brand.content, ...content },
    ...("description" in answer.content ? { description: description as Pair | null } : {}),
    updated_at: answer.updated_at,
  };
}

/** The server's refusal of a pick that is not this brand's (brands/[id]/content/route.ts). */
export const isOtherBrands = (detail: string | null) =>
  /^best_sellers: not products/.test(detail ?? "");

function changed<T extends object>(saved: T, form: T): Partial<T> {
  return Object.fromEntries(
    Object.entries(form).filter(
      ([key, value]) => JSON.stringify(value) !== JSON.stringify(saved[key as keyof T]),
    ),
  ) as Partial<T>;
}
