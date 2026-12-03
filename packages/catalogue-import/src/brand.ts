import { slugify, wordForm } from "./text.ts";

export type Brand = {
  name: string;
  handle: string;
  aliases: string[];
  modelPattern: RegExp | null;
};

export type BrandMatch = { name: string; handle: string; via: "alias" | "model_pattern" };

export function loadBrands(rows: Record<string, string>[]): Brand[] {
  return rows.map((r) => {
    const name = r.brand!.trim();
    return {
      name,
      handle: slugify(name),
      aliases: (r.aliases ?? "")
        .split(";")
        .map((a) => a.trim())
        .filter(Boolean),
      modelPattern: r.model_pattern?.trim() ? new RegExp(r.model_pattern.trim(), "i") : null,
    };
  });
}

/**
 * Brand from a staff-typed name: the curated alias that appears earliest as a whole word.
 * Falls back to curated model-number prefixes (e.g. `DH-` = Dahua) on the code or name.
 * Returns null when nothing in the list matches: unknown brands are reported, never guessed.
 */
export function detectBrand(brands: Brand[], text: string, code = ""): BrandMatch | null {
  const words = wordForm(text);
  let best: { brand: Brand; at: number } | null = null;
  for (const brand of brands) {
    for (const alias of brand.aliases) {
      const at = words.indexOf(wordForm(alias));
      if (at >= 0 && (!best || at < best.at)) best = { brand, at };
    }
  }
  if (best) return { name: best.brand.name, handle: best.brand.handle, via: "alias" };
  for (const brand of brands) {
    if (!brand.modelPattern) continue;
    if (brand.modelPattern.test(code.trim()) || brand.modelPattern.test(text.trim())) {
      return { name: brand.name, handle: brand.handle, via: "model_pattern" };
    }
  }
  return null;
}

/** Canonical brand for a researched brand string (`WD` → Western Digital); exact name first. */
export function canonicalBrand(brands: Brand[], researched: string): BrandMatch | null {
  const exact = brands.find((b) => b.name.toLowerCase() === researched.trim().toLowerCase());
  if (exact) return { name: exact.name, handle: exact.handle, via: "alias" };
  return detectBrand(brands, researched);
}
