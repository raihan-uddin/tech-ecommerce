import { CONTENT_LIMITS, productSeoSchema } from "@technova/clients/content";
import {
  lengthCheck,
  SERP_DESCRIPTION_CHARS,
  SERP_TITLE_CHARS,
  textChars,
  type LengthCheck,
} from "@technova/clients/content-rules";
import type { Product } from "./product.ts";

/**
 * The product's search and sharing texts (issue 2362), ported from the old admin's product SEO
 * widget: what the card reads from metadata, the counters, the checks it makes before sending and
 * the Google previews. `POST /admin/products/:id/seo` decides everything else (rights, the same
 * schema again, the activity log).
 */

export const SEO_KEYS = [
  "seo_title",
  "seo_title_bn",
  "seo_description",
  "seo_description_bn",
  "og_image",
] as const;
export type SeoKey = (typeof SEO_KEYS)[number];
export type SeoForm = Record<SeoKey, string>;

export const seoPath = (productId: string) => `/admin/products/${productId}/seo` as const;

const str = (v: unknown) => (typeof v === "string" ? v : "");

export function seoFormOf(metadata: Record<string, unknown> | null | undefined): SeoForm {
  const m = metadata ?? {};
  return Object.fromEntries(SEO_KEYS.map((k) => [k, str(m[k])])) as SeoForm;
}

/** About what a search result shows (`shown`, a warning above it) and the hard limit (`max`). */
export const SEO_LENGTHS = {
  title: { shown: SERP_TITLE_CHARS, max: CONTENT_LIMITS.seo_title },
  description: { shown: SERP_DESCRIPTION_CHARS, max: CONTENT_LIMITS.seo_description },
} as const;

const lengthsOf = (key: Exclude<SeoKey, "og_image">) =>
  key.startsWith("seo_title") ? SEO_LENGTHS.title : SEO_LENGTHS.description;

/** The counter beside a field: the same rule the save uses (content-rules `lengthCheck`). */
export function seoCounter(
  key: Exclude<SeoKey, "og_image">,
  value: string,
): LengthCheck & { shown: number } {
  const limits = lengthsOf(key);
  return { ...lengthCheck(value, limits), shown: limits.shown };
}

/** Only the keys that changed are sent; "" clears one. */
export function seoChanges(saved: SeoForm, form: SeoForm): Partial<SeoForm> {
  const out: Partial<SeoForm> = {};
  for (const key of SEO_KEYS) {
    const value = form[key].trim();
    if (value !== saved[key].trim()) out[key] = value;
  }
  return out;
}

export type SeoProblem = "too_long" | "html" | "og_image";

/** What the server's schema would refuse in `patch`, per field. */
export function seoErrors(patch: Partial<SeoForm>): Partial<Record<SeoKey, SeoProblem>> {
  if (!Object.keys(patch).length) return {};
  const result = productSeoSchema.safeParse(patch);
  if (result.success) return {};
  const out: Partial<Record<SeoKey, SeoProblem>> = {};
  for (const issue of result.error.issues) {
    const key = issue.path[0] as SeoKey | undefined;
    if (!key || !SEO_KEYS.includes(key) || out[key]) continue;
    out[key] = key === "og_image" ? "og_image" : issue.code === "too_big" ? "too_long" : "html";
  }
  return out;
}

/**
 * Text as a search result cuts it: whole words up to `max` characters, then "…". Never cut inside
 * a character (an emoji, a Bangla conjunct). A guide only: nothing is cut on save.
 */
export function serpCut(text: string, max: number): string {
  const chars = textChars(text.replace(/\s+/g, " ").trim());
  if (chars.length <= max) return chars.join("");
  const cut = chars.slice(0, max - 1);
  const space = cut.lastIndexOf(" ");
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).join("").trimEnd()}…`;
}

const HOST = /^[a-z0-9.-]+$/;

/** "shop.example › bn › dahua-ipc"; without a valid shop host, the path alone. */
export function serpUrl(storeHost: string, path: string): string {
  const parts = path.split("/").filter(Boolean);
  if (!HOST.test(storeHost) || storeHost.includes("..")) return `/${parts.join("/")}`;
  return [storeHost, ...parts].join(" › ");
}

export type Preview = {
  lang: "en" | "bn";
  url: string;
  title: string;
  description: string;
};

/**
 * The English and Bangla results, with the old widget's fallbacks: an empty field shows the
 * product's name and description; the Bangla page falls back to the English override first.
 */
export function previewsOf(
  form: SeoForm,
  product: Pick<Product, "title" | "description" | "handle">,
  storeHost: string,
): [Preview, Preview] {
  const t = (s: string) => s.trim();
  const title = t(form.seo_title) || str(product.title);
  const description = t(form.seo_description) || (product.description ?? "");
  return [
    {
      lang: "en",
      url: serpUrl(storeHost, `/${product.handle}`),
      title: serpCut(title, SEO_LENGTHS.title.shown),
      description: serpCut(description, SEO_LENGTHS.description.shown),
    },
    {
      lang: "bn",
      url: serpUrl(storeHost, `/bn/${product.handle}`),
      title: serpCut(t(form.seo_title_bn) || title, SEO_LENGTHS.title.shown),
      description: serpCut(
        t(form.seo_description_bn) || description,
        SEO_LENGTHS.description.shown,
      ),
    },
  ];
}

// --- Suggestions: made here from the product's own facts, never saved until staff press Save ---

type Facts = Pick<Product, "title" | "brand" | "metadata">;

const has = (text: string, part: string) => text.toLowerCase().includes(part.toLowerCase());

/** The name, with the brand before it and the model after it when the name lacks them. */
function named(name: string, product: Facts): string {
  const brand = product.brand?.name?.trim() ?? "";
  const model = str(product.metadata?.model_number).trim();
  let out = name.replace(/\s+/g, " ").trim();
  if (!out) return "";
  if (brand && !has(out, brand)) out = `${brand} ${out}`;
  if (model && !has(out, model)) out = `${out} ${model}`;
  return out;
}

const differs = (suggestion: string, current: string) =>
  suggestion && suggestion !== current.trim() ? suggestion : null;

/** English search title: name + brand + model. Null when it would change nothing. */
export const titleSuggestion = (product: Facts, current: string): string | null =>
  differs(named(str(product.title), product), current);

/** Bangla search title from the Bangla product name (issue 303), when there is one. */
export const titleBnSuggestion = (product: Facts, current: string): string | null =>
  differs(named(str(product.metadata?.title_bn), product), current);

/**
 * English search description from the key features: whole features, joined as sentences, while
 * they fit what a result shows. Null without features.
 */
export function descriptionSuggestion(product: Facts, current: string): string | null {
  const raw = product.metadata?.features;
  const features = (Array.isArray(raw) ? raw : [])
    .filter((f): f is string => typeof f === "string")
    .map((f) =>
      f
        .replace(/\s+/g, " ")
        .trim()
        .replace(/[.;,:]+$/, ""),
    )
    .filter(Boolean);
  if (!features.length) return null;
  const lead = named(str(product.title), product);
  let out = lead ? `${lead}: ${features[0]}.` : `${features[0]}.`;
  for (const f of features.slice(1)) {
    const next = `${out} ${f}.`;
    if (textChars(next).length > SEO_LENGTHS.description.shown) break;
    out = next;
  }
  return differs(out, current);
}

// --- Advanced (issue 2363): canonical page, Google and Meta feeds, GTIN, Hide from Google ---

/** `canonical_url`, `merchant_feed` and `gtin` go to the SEO route; `noindex` to the product. */
export type Advanced = {
  canonical_url: string;
  merchant_feed: boolean;
  gtin: string;
  noindex: boolean;
};

export function advancedOf(metadata: Record<string, unknown> | null | undefined): Advanced {
  const m = metadata ?? {};
  return {
    canonical_url: str(m.canonical_url),
    // Listed unless staff switched it off.
    merchant_feed: m.merchant_feed !== false,
    gtin: str(m.gtin),
    noindex: m.seo_noindex === true,
  };
}

export type AdvancedPatch = Partial<Pick<Advanced, "canonical_url" | "merchant_feed" | "gtin">>;

/** What changed: the SEO route's keys, and whether Hide from Google changed. */
export function advancedChanges(
  saved: Advanced,
  form: Advanced,
): { seo: AdvancedPatch; noindex: boolean | null } {
  const seo: AdvancedPatch = {};
  if (form.canonical_url.trim() !== saved.canonical_url) {
    seo.canonical_url = form.canonical_url.trim();
  }
  if (form.merchant_feed !== saved.merchant_feed) seo.merchant_feed = form.merchant_feed;
  if (form.gtin.trim() !== saved.gtin) seo.gtin = form.gtin.trim();
  return { seo, noindex: form.noindex !== saved.noindex ? form.noindex : null };
}

export type AdvancedProblem = "canonical" | "gtin" | "too_long";

/** A full address is checked by the server (is it this shop?) and saved as its path. */
export const isFullUrl = (s: string) => /^https?:\/\//i.test(s.trim());

export function advancedErrors(
  patch: AdvancedPatch,
): Partial<Record<"canonical_url" | "gtin", AdvancedProblem>> {
  const checked = { ...patch };
  if (checked.canonical_url !== undefined && isFullUrl(checked.canonical_url)) {
    delete checked.canonical_url;
  }
  if (!Object.keys(checked).length) return {};
  const result = productSeoSchema.safeParse(checked);
  if (result.success) return {};
  const out: Partial<Record<"canonical_url" | "gtin", AdvancedProblem>> = {};
  for (const issue of result.error.issues) {
    const key = issue.path[0];
    if (key !== "canonical_url" && key !== "gtin") continue;
    out[key] ??= issue.code === "too_big" ? "too_long" : key === "gtin" ? "gtin" : "canonical";
  }
  return out;
}

/** What `GET /admin/seo/canonical-check` found for a path of this shop (issue 1324). */
export type CanonicalProblem = "noindex" | "redirected" | "missing";

/** The path the check may be asked about: a path of this shop, not the product's own. */
export function canonicalToCheck(value: string, handle: string): string | null {
  const path = value.trim();
  if (!path.startsWith("/") || path === `/${handle}`) return null;
  return path;
}

export const canonicalCheckPath = (path: string, handle: string) =>
  `/admin/seo/canonical-check?path=${encodeURIComponent(path)}&handle=${encodeURIComponent(handle)}` as const;

/** Words typed in the canonical field, for the product search (not a path, not a link). */
export function canonicalSearch(value: string): string {
  const s = value.trim().replace(/^\//, "");
  return isFullUrl(s) || s.length < 2 ? "" : s.slice(0, 100);
}

/**
 * After a save: the saved values of the sent keys are what the server stored (it tidies spaces,
 * GTIN dashes and full links). A field still holding what was sent shows the stored value too; a
 * field typed in while the save ran keeps the typing.
 */
export function afterSave<F extends Record<string, string | boolean>>(
  form: F,
  sent: Partial<F>,
  stored: F,
): { saved: Partial<F>; form: F } {
  const same = (a: unknown, b: unknown) =>
    typeof a === "string" && typeof b === "string" ? a.trim() === b.trim() : a === b;
  const saved: Partial<F> = {};
  const next = { ...form };
  for (const key of Object.keys(sent) as (keyof F)[]) {
    saved[key] = stored[key];
    if (same(form[key], sent[key])) next[key] = stored[key];
  }
  return { saved, form: next };
}

/** The sharing image as the browser can load it: a path of the shop on the shop's host. */
export function sharingImageSrc(value: string, storeHost: string): string | null {
  const v = value.trim();
  if (!v) return null;
  if (/^https:\/\//i.test(v)) return v;
  if (!v.startsWith("/") || v.startsWith("//")) return null;
  return HOST.test(storeHost) && !storeHost.includes("..") ? `https://${storeHost}${v}` : null;
}
