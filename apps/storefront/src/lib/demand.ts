import { normalizeBdMobile, toLatinDigits } from "@technova/ui";

// Demand forms (#185 notify me, #186 request this product). Bodies match the backend's strict
// store validators (#685): POST /store/demand/alerts and POST /store/demand/requests; unknown
// keys are rejected there, so nothing else is sent. Validation runs in the server action; the
// same rules are on the inputs (required, type=email) so most mistakes never leave the browser.

export type FieldError = "required" | "email" | "phone" | "quantity" | "date" | "dateFar";
export type DemandLocale = "en" | "bn";

export interface StockAlertBody {
  variant_id: string;
  email: string;
  phone?: string;
  /** Language of the back-in-stock email. Email only at launch (HANDOFF §2). */
  locale: DemandLocale;
}

export interface ProductRequestBody {
  variant_id?: string;
  /** Free text when the product is not in the catalogue (search with no results). */
  product_text?: string;
  quantity: number;
  name: string;
  phone: string;
  email?: string;
  note?: string;
  locale: DemandLocale;
}

/**
 * Which demand forms the shop offers (admin settings `demand`, issue 323). Both are on until
 * the shop turns one off; the backend refuses the form too.
 */
export function demandFlags(
  demand: { notify_me?: boolean; product_requests?: boolean } | null | undefined,
): { notify: boolean; request: boolean } {
  return { notify: demand?.notify_me !== false, request: demand?.product_requests !== false };
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_TEXT = 500;

const text = (form: FormData, key: string) => {
  const v = form.get(key);
  return typeof v === "string" ? v.trim().slice(0, MAX_TEXT) : "";
};

const localeOf = (form: FormData): DemandLocale => (text(form, "locale") === "bn" ? "bn" : "en");

type Parsed<T> = { ok: true; body: T } | { ok: false; errors: Record<string, FieldError> };

/** Notify me: email required, mobile optional (validated when given). */
export function parseStockAlert(form: FormData): Parsed<StockAlertBody> {
  const errors: Record<string, FieldError> = {};
  const variant = text(form, "variant_id");
  const email = text(form, "email");
  const rawPhone = text(form, "phone");
  const phone = rawPhone ? normalizeBdMobile(rawPhone) : null;
  if (!email) errors.email = "required";
  else if (!EMAIL.test(email)) errors.email = "email";
  if (rawPhone && !phone) errors.phone = "phone";
  if (!variant || Object.keys(errors).length) return { ok: false, errors };
  return {
    ok: true,
    body: { variant_id: variant, email, ...(phone ? { phone } : {}), locale: localeOf(form) },
  };
}

export interface PriceAlertBody {
  variant_id: string;
  email: string;
  /** Whole taka, below the price shown now. */
  target_amount: number;
  locale: DemandLocale;
}

/**
 * Price alert (issue 905): an email and a whole-taka price below the price shown now (`price`,
 * a hidden field). The backend checks the price again against the real one.
 */
export function parsePriceAlert(form: FormData): Parsed<PriceAlertBody> {
  const errors: Record<string, FieldError> = {};
  const variant = text(form, "variant_id");
  const email = text(form, "email");
  // Bangla digits are typed on /bn (issue 2113).
  const amount = toLatinDigits(text(form, "target_amount")).replace(/[,\s৳]/g, "");
  const target = /^\d+$/.test(amount) ? Number(amount) : NaN;
  const price = Number(text(form, "price"));
  if (!email) errors.email = "required";
  else if (!EMAIL.test(email)) errors.email = "email";
  if (!(target >= 1) || !(target < price)) errors.target_amount = "required";
  if (!variant || Object.keys(errors).length) return { ok: false, errors };
  return {
    ok: true,
    body: { variant_id: variant, email, target_amount: target, locale: localeOf(form) },
  };
}

/** Today in Bangladesh ("YYYY-MM-DD"): the earliest "Needed by" date (issue 1311). */
export function dhakaToday(now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Dhaka" }).format(now);
}

/** The latest "Needed by" date: two years from today in Bangladesh (review of #1311). */
export function dhakaLatest(now = new Date()): string {
  const today = dhakaToday(now);
  return `${Number(today.slice(0, 4)) + 2}${today.slice(4)}`;
}

/**
 * What is wrong with a "Needed by" date, or null: it must be a real calendar date "YYYY-MM-DD"
 * from today in Bangladesh ("date" otherwise) up to two years ahead ("dateFar").
 */
export function neededByError(value: string, now = new Date()): "date" | "dateFar" | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return "date";
  const d = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(d.getTime()) || !d.toISOString().startsWith(value)) return "date";
  if (value < dhakaToday(now)) return "date";
  return value > dhakaLatest(now) ? "dateFar" : null;
}

/**
 * Request this product: quantity ≥ 1, name and BD mobile required; email optional; "needed by"
 * optional, today or later (owner, 16 Dec 2026) and within two years. Company and "needed by" have no column in the
 * contract, so they go into the note for staff.
 */
export function parseProductRequest(form: FormData, now = new Date()): Parsed<ProductRequestBody> {
  const errors: Record<string, FieldError> = {};
  const variant = text(form, "variant_id");
  const product = text(form, "product_text");
  const quantity = Number(text(form, "quantity"));
  const name = text(form, "name");
  const rawPhone = text(form, "phone");
  const phone = normalizeBdMobile(rawPhone);
  const email = text(form, "email");
  // The backend needs at least 2 characters of free text.
  if (!variant && product.length < 2) errors.product_text = "required";
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 9999) errors.quantity = "quantity";
  if (!name) errors.name = "required";
  if (!rawPhone) errors.phone = "required";
  else if (!phone) errors.phone = "phone";
  if (email && !EMAIL.test(email)) errors.email = "email";
  const neededBy = text(form, "needed_by");
  const dateError = neededBy ? neededByError(neededBy, now) : null;
  if (dateError) errors.needed_by = dateError;
  if (Object.keys(errors).length) return { ok: false, errors };
  const note = [
    text(form, "note"),
    text(form, "company") && `Company: ${text(form, "company")}`,
    neededBy && `Needed by: ${neededBy}`,
  ]
    .filter(Boolean)
    .join("\n");
  return {
    ok: true,
    body: {
      ...(variant ? { variant_id: variant } : { product_text: product }),
      quantity,
      name: name.slice(0, 120),
      phone: phone!,
      ...(email ? { email } : {}),
      ...(note ? { note } : {}),
      locale: localeOf(form),
    },
  };
}
