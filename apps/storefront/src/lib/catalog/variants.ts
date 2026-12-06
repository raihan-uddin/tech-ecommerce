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

/**
 * The variant the page opens on: the one named in `?variant` when it exists, else the first one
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
