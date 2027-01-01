import { CONTENT_LIMITS } from "@technova/clients/content";
import { lengthCheck } from "@technova/clients/content-rules";
import type { Product } from "./product.ts";

/**
 * The product screen's Bangla version card (issue 2371): the name, description and short summary
 * on the Bangla page, kept in the product's metadata. Saved through
 * `POST /admin/products/:id/content` with these three keys only, so the other content keys stay
 * as they are. The API checks them again with the storefront's own read rules.
 */
export type Bangla = { title_bn: string; description_bn: string; summary_bn: string };
export const BANGLA_KEYS = ["title_bn", "description_bn", "summary_bn"] as const;

export const BANGLA_MAX: Record<keyof Bangla, number> = {
  title_bn: CONTENT_LIMITS.product_title,
  description_bn: CONTENT_LIMITS.product_description,
  summary_bn: CONTENT_LIMITS.summary,
};

export const contentPath = (id: string) => `/admin/products/${id}/content` as const;

const textOf = (meta: Record<string, unknown> | null | undefined, key: string): string => {
  const v = meta?.[key];
  return typeof v === "string" ? v : "";
};

export function banglaOf(product: Product): Bangla {
  const meta = product.metadata;
  return {
    title_bn: textOf(meta, "title_bn"),
    description_bn: textOf(meta, "description_bn"),
    summary_bn: textOf(meta, "summary_bn"),
  };
}

/** Only the keys that changed, trimmed as the API stores them; "" clears one (the route's rule). */
export function banglaChanges(saved: Bangla, form: Bangla): Partial<Bangla> {
  const out: Partial<Bangla> = {};
  for (const k of BANGLA_KEYS) {
    const now = form[k].trim();
    if (now !== saved[k].trim()) out[k] = now;
  }
  return out;
}

export type BanglaErrors = Partial<Record<keyof Bangla, "too_long">>;

/** The shared limits (content-rules.ts), counted as the shop counts them. */
export function banglaErrors(form: Bangla): BanglaErrors {
  const errors: BanglaErrors = {};
  for (const k of BANGLA_KEYS) {
    // Checked as saved: the API trims first.
    if (lengthCheck(form[k].trim(), { max: BANGLA_MAX[k] }).tone === "error") {
      errors[k] = "too_long";
    }
  }
  return errors;
}

/**
 * "Copy English to start": the English name and description go into the Bangla fields that are
 * still empty, so staff translate in place. A field with text is never overwritten.
 */
export function copyEnglish(form: Bangla, product: Pick<Product, "title" | "description">): Bangla {
  return {
    ...form,
    title_bn: form.title_bn.trim() ? form.title_bn : (product.title ?? ""),
    description_bn: form.description_bn.trim() ? form.description_bn : (product.description ?? ""),
  };
}

/** Whether "Copy English to start" would change anything. */
export function canCopyEnglish(
  form: Bangla,
  product: Pick<Product, "title" | "description">,
): boolean {
  const next = copyEnglish(form, product);
  return next.title_bn !== form.title_bn || next.description_bn !== form.description_bn;
}
