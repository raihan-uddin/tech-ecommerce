import { CONTENT_LIMITS } from "@technova/clients/content";
import { lengthCheck } from "@technova/clients/content-rules";

/**
 * The product screen's basics (issue 2313): what it reads, and the plain checks it makes before
 * sending. The API decides everything else: rights, the handle's form, the redirect from the old
 * address and the activity log.
 */

/** One read for the whole screen; the saves ask for the same shape back. */
export const PRODUCT_FIELDS = [
  "id",
  "title",
  "handle",
  "status",
  "description",
  "thumbnail",
  "updated_at",
  "variants.id",
  "variants.title",
  "variants.sku",
  "categories.id",
  "categories.name",
  "brand.id",
  "brand.name",
  // Model, warranty and key specs (issue 2316) live in metadata.
  "metadata",
].join(",");

export type Product = {
  id: string;
  title: string;
  handle: string;
  status: string;
  description: string | null;
  thumbnail: string | null;
  updated_at: string;
  variants?: { id: string; title?: string | null; sku: string | null }[] | null;
  categories?: { id: string; name: string }[] | null;
  brand?: { id: string; name: string } | null;
  metadata?: Record<string, unknown> | null;
};

export const productPath = (id: string, fields = PRODUCT_FIELDS) =>
  `/admin/products/${id}?fields=${encodeURIComponent(fields)}` as const;

export function skusOf(product: Product): string[] {
  return (product.variants ?? []).flatMap((v) => (v.sku ? [v.sku] : []));
}

// --- Basics: name, description, handle ---

export type Basics = { title: string; description: string; handle: string };

export const basicsOf = (p: Product): Basics => ({
  title: p.title ?? "",
  description: p.description ?? "",
  handle: p.handle ?? "",
});

export const NAME_MAX = CONTENT_LIMITS.product_title;
export const DESCRIPTION_MAX = CONTENT_LIMITS.product_description;

export type BasicsErrors = Partial<Record<keyof Basics, "required" | "too_long">>;

/** The shared text limits (content-rules.ts); an empty name or address is refused. */
export function basicsErrors(form: Basics): BasicsErrors {
  const errors: BasicsErrors = {};
  if (!form.title.trim()) errors.title = "required";
  else if (lengthCheck(form.title, { max: NAME_MAX }).tone === "error") errors.title = "too_long";
  if (lengthCheck(form.description, { max: DESCRIPTION_MAX }).tone === "error") {
    errors.description = "too_long";
  }
  if (!form.handle.trim()) errors.handle = "required";
  return errors;
}

/**
 * Only what changed is sent: a role that may change texts but not the address (the route table's
 * `catalogue.edit_content`) can save a name without touching the handle.
 */
export function basicsChanges(saved: Basics, form: Basics): Partial<Basics> {
  const out: Partial<Basics> = {};
  if (form.title.trim() !== saved.title) out.title = form.title.trim();
  if (form.description !== saved.description) out.description = form.description;
  if (form.handle.trim() !== saved.handle) out.handle = form.handle.trim();
  return out;
}

// --- Status ---

export type Gap = "no_price" | "no_category" | "stock_not_counted" | "needs_photo";
const GAPS: readonly Gap[] = ["no_price", "no_category", "stock_not_counted", "needs_photo"];

/**
 * What the products overview (the server's own flags) says is missing for publishing; null when
 * the product's row was not found, so nobody can say nothing is missing.
 */
export function gapsOf(row: Partial<Record<Gap, unknown>> | undefined): Gap[] | null {
  return row ? GAPS.filter((g) => row[g] === true) : null;
}

/** The overview's search takes at most this many characters (products-overview route). */
export const OVERVIEW_Q_MAX = 100;

/** Medusa also has `proposed` and `rejected`: the shop shows only `published`, so they are drafts. */
export const statusOf = (status: string): "published" | "draft" =>
  status === "published" ? "published" : "draft";

/** The product screen's sections that "Next steps" after "Add product" link to (#2315, #2316). */
export const SECTION = { photos: "photos", specs: "specs", status: "status" } as const;

// --- Categories ---

export type Category = { id: string; name: string; parent_category_id: string | null };
export type CategoryOption = { id: string; label: string };

/** Every category as "Parent › Child", in that order. */
export function categoryOptions(categories: readonly Category[]): CategoryOption[] {
  const byId = new Map(categories.map((c) => [c.id, c]));
  const label = (c: Category) => {
    const names = [c.name];
    const seen = new Set([c.id]);
    let parent = c.parent_category_id ? byId.get(c.parent_category_id) : undefined;
    while (parent && !seen.has(parent.id)) {
      seen.add(parent.id);
      names.unshift(parent.name);
      parent = parent.parent_category_id ? byId.get(parent.parent_category_id) : undefined;
    }
    return names.join(" › ");
  };
  return categories
    .map((c) => ({ id: c.id, label: label(c) }))
    .sort((a, b) => a.label.localeCompare(b.label));
}

/** Case-insensitive match on every word typed. */
export function matches(label: string, search: string): boolean {
  const text = label.toLowerCase();
  return search
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((word) => text.includes(word));
}

// --- Links ---

const HOST = /^[a-z0-9.-]+$/;

/** The shop's product page (`/<handle>`), or null without a valid host. */
export function livePageHref(storeHost: string, handle: string): string | null {
  if (!HOST.test(storeHost) || storeHost.includes("..")) return null;
  return `https://${storeHost}/${encodeURIComponent(handle)}`;
}

/** A product (or an order) in the Medusa admin, which stays at admin.<domain> during the switch-over. */
export function oldAdminHref(
  storeHost: string,
  id: string,
  section: "products" | "orders" = "products",
): string | null {
  if (!HOST.test(storeHost) || storeHost.includes("..")) return null;
  return `https://admin.${storeHost}/app/${section}/${encodeURIComponent(id)}`;
}

/**
 * A save carries the version it was made from (`additional_data.expected_updated_at`, #2325): the
 * API refuses it with 409 when the product changed since, and writes nothing. Merged with what
 * else the body has in `additional_data` (the brand).
 */
export function withExpected(
  body: Record<string, unknown>,
  updatedAt: string,
): Record<string, unknown> {
  const extra = (body.additional_data ?? {}) as Record<string, unknown>;
  return { ...body, additional_data: { ...extra, expected_updated_at: updatedAt } };
}
