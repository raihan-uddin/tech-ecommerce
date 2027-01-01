import { lengthCheck } from "@technova/clients/content-rules";
import { MAX_PRICE, parseTaka } from "./price.ts";
import { DESCRIPTION_MAX, NAME_MAX, OVERVIEW_Q_MAX } from "./product.ts";

/**
 * "Add product" (issue 2318): the plain checks before sending, and the one request that creates
 * the product. The API decides the rest: rights, a SKU used twice, the shop's shipping profile
 * (set by the server on every new product, #1866) and the activity log.
 */

export type NewProduct = {
  title: string;
  sku: string;
  brandId: string;
  categoryId: string;
  /** Whole taka as typed; ignored with call for price. */
  price: string;
  callForPrice: boolean;
  description: string;
  /** The page address; empty lets the shop make one from the name. */
  handle: string;
};

export const EMPTY: NewProduct = {
  title: "",
  sku: "",
  brandId: "",
  categoryId: "",
  price: "",
  callForPrice: false,
  description: "",
  handle: "",
};

/** Something was typed or picked: leaving the page would lose it (issue 2400). */
export const isStarted = (form: NewProduct): boolean =>
  (Object.keys(EMPTY) as (keyof NewProduct)[]).some((k) => form[k] !== EMPTY[k]);

/** The overview's search finds a SKU by up to this many characters. */
export const SKU_MAX = OVERVIEW_Q_MAX;

export type NewProductErrors = Partial<
  Record<
    "title" | "sku" | "categoryId" | "price" | "description" | "handle",
    "required" | "too_long" | "not_whole" | "too_high" | "taken" | "bad"
  >
>;

/**
 * The price in whole taka, or null when it is not a whole number from 1 to MAX_PRICE. Grouping
 * commas are fine ("1,18,500"), the same rule as the price tile (parseTaka, issue 2400).
 */
export function takaOf(price: string): number | null {
  const amount = parseTaka(price);
  return typeof amount === "number" && amount > 0 ? amount : null;
}

/** What the form refuses before anything is sent. Brand and description may stay empty. */
export function newProductErrors(form: NewProduct): NewProductErrors {
  const errors: NewProductErrors = {};
  if (!form.title.trim()) errors.title = "required";
  else if (lengthCheck(form.title, { max: NAME_MAX }).tone === "error") errors.title = "too_long";
  if (!form.sku.trim()) errors.sku = "required";
  else if (form.sku.trim().length > SKU_MAX) errors.sku = "too_long";
  if (!form.categoryId) errors.categoryId = "required";
  if (!form.callForPrice) {
    if (!form.price.trim()) errors.price = "required";
    else if (takaOf(form.price) === null) {
      // Digits (and commas) that make too big a number; anything else is not whole taka.
      const digits = /^\d[\d,]*$/.test(form.price.trim());
      const amount = Number(form.price.trim().replace(/,/g, ""));
      errors.price = digits && amount > MAX_PRICE ? "too_high" : "not_whole";
    }
  }
  if (lengthCheck(form.description, { max: DESCRIPTION_MAX }).tone === "error") {
    errors.description = "too_long";
  }
  if (form.handle.trim() && !handleOk(form.handle.trim())) errors.handle = "bad";
  return errors;
}

/** The most rows the overview gives per page. */
const PAGE = 100;

/** The overview's search for one SKU (it also matches names and addresses that contain it). */
export const skuSearchPath = (sku: string, offset = 0) =>
  `/admin/products-overview?q=${encodeURIComponent(sku.trim())}&limit=${PAGE}&offset=${offset}` as const;

type OverviewPage = { products: { skus?: string[] | null }[]; count: number };

/** The most pages the check reads; past them the server's own refusal decides. */
export const SKU_PAGES = 20;

/**
 * Whether a product has the SKU, page by page. False also when it cannot tell within
 * SKU_PAGES pages: the API refuses a SKU used twice anyway, and the form then says so.
 */
export async function skuInUse(
  sku: string,
  read: (path: ReturnType<typeof skuSearchPath>) => Promise<OverviewPage>,
): Promise<boolean> {
  for (let i = 0; i < SKU_PAGES; i++) {
    const offset = i * PAGE;
    const page = await read(skuSearchPath(sku, offset));
    if (skuTaken(page.products, sku)) return true;
    if (!page.products.length || offset + page.products.length >= page.count) return false;
  }
  return false;
}

/** Whether a row of that search already has the SKU; case is ignored, so `ab-1` is `AB-1`. */
export function skuTaken(rows: readonly { skus?: string[] | null }[], sku: string): boolean {
  const want = sku.trim().toLowerCase();
  return rows.some((row) => (row.skus ?? []).some((s) => s.toLowerCase() === want));
}

/** What the create answers with: the new product and its one variant. */
export const CREATE_PATH = "/admin/products?fields=id,variants.id" as const;

/**
 * Core `POST /admin/products`: a draft in the shop's sales channel, one variant whose stock is
 * counted and cannot be ordered beyond it, and only the plain BDT price ("Price BDT", no region
 * price). Call for price sends no price: the next request switches it on.
 */
export function newProductBody(form: NewProduct, salesChannelId: string) {
  const amount = form.callForPrice ? null : takaOf(form.price);
  return {
    title: form.title.trim(),
    ...(form.handle.trim() ? { handle: form.handle.trim() } : {}),
    ...(form.description.trim() ? { description: form.description } : {}),
    status: "draft",
    sales_channels: [{ id: salesChannelId }],
    categories: [{ id: form.categoryId }],
    options: [{ title: "Default option", values: ["Default option value"] }],
    variants: [
      {
        title: "Default variant",
        sku: form.sku.trim(),
        options: { "Default option": "Default option value" },
        manage_inventory: true,
        allow_backorder: false,
        prices: amount === null ? [] : [{ currency_code: "bdt", amount }],
      },
    ],
    ...(form.brandId ? { additional_data: { brand_id: form.brandId } } : {}),
  };
}

/** `POST /admin/variants/:id/pricing`: call for price on, no card price. */
export const CALL_FOR_PRICE = { card_amount: null, call_for_price: true } as const;

/** The product screen of a product just made: it shows the next steps. */
export const createdPath = (id: string) => `/catalogue/products/${id}?new=1`;

/**
 * Who sees "Add product": a product is made with its price, so the route table asks for both
 * rights (Owner, Manager and Developer by default). Only what is drawn: the API decides.
 */
export const canCreateProducts = (permissions: readonly string[]): boolean =>
  permissions.includes("catalogue.edit") && permissions.includes("prices.edit");

/** "Already in the shop?" (issue 2368): the search starts at this many characters. */
export const MATCH_MIN = 3;
/** …and this long after the last key. */
export const MATCH_WAIT_MS = 400;
/** …and names at most this many products. */
export const MATCH_LIMIT = 5;

/** What to search for while a name or SKU is typed; null below MATCH_MIN characters. */
export function matchQuery(typed: string): string | null {
  const text = typed.trim().slice(0, OVERVIEW_Q_MAX).trim();
  return text.length >= MATCH_MIN ? text : null;
}

/** The overview's search (name, address or SKU contains it) for the products already made. */
export const matchPath = (q: string) =>
  `/admin/products-overview?tab=all&q=${encodeURIComponent(q)}&limit=${MATCH_LIMIT}` as const;

export type Match = { id: string; title: string; status: string; skus?: string[] | null };

// --- Suggestions from the name (issue 2360, slice 4) ---

/**
 * "Make from name", and the address the shop makes when none is given: Medusa's own `toHandle`
 * (@medusajs/utils), so both are the same. "Dome Camera 4MP IR" → "dome-camera-4mp-ir". Empty
 * when nothing is left (the shop then makes a random one).
 */
export function handleFrom(title: string): string {
  return title
    .toLowerCase()
    .replace(/ß/g, "ss")
    .replace(/[^\p{L}\p{N}\s_-]/gu, "")
    .replace(/[\s_]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
}

/** The shop's rule for a typed address (Medusa's `isValidHandle`): lower case, single hyphens. */
export function handleOk(handle: string): boolean {
  return (
    !/[A-Z]/.test(handle) &&
    /^[\p{Ll}\p{Lo}\p{Lm}\p{N}]+(?:-[\p{Ll}\p{Lo}\p{Lm}\p{N}]+)*$/u.test(handle)
  );
}

/** A text's words, lower case, a plural "s" dropped: "Dome Cameras" → ["dome", "camera"]. */
const words = (text: string) =>
  (text.toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) ?? []).map((w) =>
    w.length > 3 && w.endsWith("s") ? w.slice(0, -1) : w,
  );

/** Whether every word of `name` is in `title`: "Acme Vision" in "Acme Vision Dome 4MP". */
export function namedIn(name: string, title: string): boolean {
  const have = new Set(words(title));
  const need = words(name);
  return need.length > 0 && need.every((w) => have.has(w));
}

/** Brands named in the product's name, longest name first ("Acme Vision" before "Acme"). */
export function brandsNamedIn(title: string, brands: readonly { id: string; name: string }[]) {
  return brands
    .filter((b) => namedIn(b.name, title))
    .sort((a, b) => b.name.length - a.name.length)
    .slice(0, 3)
    .map((b) => b.id);
}

/**
 * Categories whose own name (the last part of "Security › Cameras › Dome") is in the product's
 * name, deepest first.
 */
export function categoriesNamedIn(
  title: string,
  options: readonly { id: string; label: string }[],
) {
  const depth = (label: string) => label.split(" › ").length;
  return options
    .filter((o) => namedIn(o.label.split(" › ").at(-1) ?? "", title))
    .sort((a, b) => depth(b.label) - depth(a.label))
    .slice(0, 5)
    .map((o) => o.id);
}
