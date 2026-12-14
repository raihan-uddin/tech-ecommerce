import { z } from "@medusajs/framework/zod";

/**
 * Staff data checks on products and the duplicate finder. Pure functions, no I/O.
 * Checks are staff-only (module product-check), never product metadata (public in the Store API).
 */
export const CHECK_REASONS = [
  "product_unclear",
  "unit_unclear",
  "no_price",
  "duplicate",
  "other",
] as const;
export type CheckReason = (typeof CHECK_REASONS)[number];
export const NOTE_MAX = 500;

/** Body of `POST /admin/products/:id/check`. `draft: true` also takes the product off the shop. */
export const FlagBody = z
  .object({
    reasons: z
      .array(z.enum(CHECK_REASONS))
      .min(1, "Pick at least one reason.")
      .max(CHECK_REASONS.length)
      .transform((r) => [...new Set(r)]),
    note: z
      .string()
      .trim()
      .max(NOTE_MAX, `The note can have at most ${NOTE_MAX} characters.`)
      .optional(),
    draft: z.boolean().optional(),
  })
  .strict();
export type FlagInput = z.infer<typeof FlagBody>;

export const ResolveBody = z.object({}).strict();

export type DuplicateProduct = {
  id: string;
  title: string;
  handle: string;
  metadata?: Record<string, unknown> | null;
  variants?: { sku?: string | null }[] | null;
};

/** Model codes compare equal ignoring case, spaces, dashes, slashes, dots and underscores. */
export function normaliseModel(v: unknown): string {
  return typeof v === "string" ? v.toUpperCase().replace(/[\s\-_/.]+/g, "") : "";
}

// Words that do not tell two products apart: filler and shop boilerplate, in no brand's favour.
const NOISE = new Set([
  "the",
  "a",
  "an",
  "and",
  "or",
  "with",
  "for",
  "of",
  "in",
  "to",
  "new",
  "original",
  "genuine",
  "official",
  "price",
  "bd",
  "bangladesh",
  "best",
  "buy",
  "online",
  "shop",
]);

/** Title key: lower case, punctuation gone, noise words dropped, words sorted. */
export function normaliseTitle(title: string): string {
  const words = title
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .split(" ")
    .filter((w) => w && !NOISE.has(w));
  return [...new Set(words)].sort().join(" ");
}

const MIN_MODEL = 3;
const MIN_TITLE_WORDS = 2;

function keysOf(p: DuplicateProduct): string[] {
  const keys = new Set<string>();
  const meta = p.metadata ?? {};
  for (const m of [meta.model_number, meta.mpn, ...(p.variants ?? []).map((v) => v.sku)]) {
    const n = normaliseModel(m);
    if (n.length >= MIN_MODEL) keys.add(`m:${n}`);
  }
  const t = normaliseTitle(p.title);
  if (t.split(" ").filter(Boolean).length >= MIN_TITLE_WORDS) keys.add(`t:${t}`);
  return [...keys];
}

/**
 * Groups of 2+ products that look like the same product: an equal model code (metadata
 * `model_number` / `mpn`, or a variant SKU) or an equal normalised title. A shared key links
 * products, and links chain (A~B by model, B~C by title puts all three together).
 * Returns product ids per group, each group sorted by handle.
 */
export function findDuplicateGroups(products: DuplicateProduct[]): string[][] {
  const parent = new Map<string, string>(products.map((p) => [p.id, p.id]));
  const find = (x: string): string => {
    let r = x;
    while (parent.get(r) !== r) r = parent.get(r)!;
    while (parent.get(x) !== r) {
      const next = parent.get(x)!;
      parent.set(x, r);
      x = next;
    }
    return r;
  };
  const owner = new Map<string, string>();
  for (const p of products) {
    for (const k of keysOf(p)) {
      const seen = owner.get(k);
      if (seen === undefined) owner.set(k, p.id);
      else parent.set(find(p.id), find(seen));
    }
  }
  const byRoot = new Map<string, DuplicateProduct[]>();
  for (const p of products) {
    const r = find(p.id);
    byRoot.set(r, [...(byRoot.get(r) ?? []), p]);
  }
  return [...byRoot.values()]
    .filter((g) => g.length > 1)
    .map((g) => g.sort((a, b) => a.handle.localeCompare(b.handle)).map((p) => p.id))
    .sort((a, b) => a[0]!.localeCompare(b[0]!));
}

/** For each product in a group, the other products of its group. */
export function twinsOf(groups: string[][]): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const g of groups)
    for (const id of g)
      out.set(
        id,
        g.filter((x) => x !== id),
      );
  return out;
}
