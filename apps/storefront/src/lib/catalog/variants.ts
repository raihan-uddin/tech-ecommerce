// Variant choice on the product page (issue 849): Medusa product options ("Lens", "Colour") and
// which variant a chosen value leads to. Pure, shared by the server (first state) and the selector.

/** One product option and its values, in the catalogue's order; only values a variant uses. */
export interface OptionGroup {
  id: string;
  title: string;
  values: string[];
}

/** What the selector needs to know about a variant. */
export interface VariantChoice {
  id: string;
  /** Option id -> this variant's value. */
  options: Record<string, string>;
  outOfStock: boolean;
}

/** The option fields read from the Store API (`*options`, `*options.values`, `*variants.options`). */
export interface OptionRecords {
  options?: { id: string; title: string; values?: { value: string }[] | null }[] | null;
  variants?:
    { id: string; options?: { option_id?: string | null; value: string }[] | null }[] | null;
}

/** Option id -> value of one variant. */
export function variantOptions(
  v: NonNullable<OptionRecords["variants"]>[number],
): Record<string, string> {
  return Object.fromEntries(
    (v.options ?? []).flatMap((o) => (o.option_id ? [[o.option_id, o.value]] : [])),
  );
}

/** The product's options, each with the values at least one variant has. */
export function optionGroups(p: OptionRecords): OptionGroup[] {
  const variants = (p.variants ?? []).map(variantOptions);
  return (p.options ?? [])
    .map((o) => ({
      id: o.id,
      title: o.title,
      values: [...new Set((o.values ?? []).map((v) => v.value))].filter((value) =>
        variants.some((v) => v[o.id] === value),
      ),
    }))
    .filter((g) => g.values.length);
}

/** Query and hash name for the chosen variant. The hash is what a chip writes (issue 1049). */
export const VARIANT_PARAM = "variant";

/**
 * The variant named in the URL. The hash wins; the query is the older deep link (`?variant=`).
 * Empty when neither names one.
 */
export function variantIdFromLocation(search: string, hash: string): string | null {
  const fromHash = new URLSearchParams(hash.replace(/^#/, "")).get(VARIANT_PARAM);
  if (fromHash) return fromHash;
  return new URLSearchParams(search).get(VARIANT_PARAM) || null;
}

/**
 * The URL GA4 compares for a history page view: everything before the fragment. A hash-only
 * change is the same page (enhanced measurement listens for pushState, replaceState and
 * popstate, and ignores the fragment).
 */
export function pageUrlWithoutHash(href: string): string {
  const hash = href.indexOf("#");
  return hash < 0 ? href : href.slice(0, hash);
}

/**
 * The same URL with the variant in the hash. The query is left as it is: removing `?variant`
 * would change the fragment-less URL, and GA4 would count a page view.
 */
export function variantInHash(href: string, id: string): string {
  const url = new URL(href);
  const params = new URLSearchParams(url.hash.replace(/^#/, ""));
  params.set(VARIANT_PARAM, id);
  url.hash = params.toString();
  return url.href;
}

/**
 * The variant the page opens on: the one named in the URL when it exists, else the first one
 * in stock, else the first. With several variants this is the page's visible first state.
 */
export function initialVariant<V extends VariantChoice>(
  variants: readonly V[],
  requested?: string | null,
): V | undefined {
  return (
    variants.find((v) => v.id === requested) ?? variants.find((v) => !v.outOfStock) ?? variants[0]
  );
}

/**
 * The variant reached by choosing `value` for option number `index` while `current` is selected,
 * or null when no such combination exists (the value is then shown disabled). Options are
 * dependent in their order: the choices of the earlier options are kept, and of the later ones
 * as many as a real variant allows, so every variant can be reached and a combination that does
 * not exist is never selected. Ties go to a variant in stock, then to the catalogue's order.
 */
export function variantFor<V extends VariantChoice>(
  variants: readonly V[],
  groups: readonly OptionGroup[],
  current: V,
  index: number,
  value: string,
): V | null {
  const group = groups[index];
  if (!group) return null;
  const earlier = groups.slice(0, index);
  const later = groups.slice(index + 1);
  const kept = (v: V) => later.filter((g) => v.options[g.id] === current.options[g.id]).length;
  const candidates = variants.filter(
    (v) =>
      v.options[group.id] === value &&
      earlier.every((g) => v.options[g.id] === current.options[g.id]),
  );
  return (
    candidates.reduce<V | null>((best, v) => {
      if (!best) return v;
      if (kept(v) !== kept(best)) return kept(v) > kept(best) ? v : best;
      return best.outOfStock && !v.outOfStock ? v : best;
    }, null) ?? null
  );
}
