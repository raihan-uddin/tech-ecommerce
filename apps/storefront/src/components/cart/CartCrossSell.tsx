import { SectionTitle } from "@technova/ui";
import type { Locale } from "next-intl";
import { getTranslations } from "next-intl/server";
import { ProductGrid } from "../ProductGrid.tsx";
import { loadCrossSell } from "../../lib/cross-sell-load.ts";

/**
 * The cart's row of up to three product cards (Figma 198:6827, issue 912). The heading does not
 * say "frequently bought": there is no order history. Rendered only when something qualifies.
 * Add to Cart uses the same card action as every other grid, which tells the one cart drawer.
 */
export async function CartCrossSell({
  productIds,
  locale,
}: {
  productIds: readonly string[];
  locale: Locale;
}) {
  const products = await loadCrossSell(productIds).catch((err) => {
    console.error("cross-sell lookup failed", err);
    return [];
  });
  if (!products.length) return null;
  const [t, tProduct] = await Promise.all([
    getTranslations({ locale, namespace: "cart" }),
    getTranslations({ locale, namespace: "product" }),
  ]);
  return (
    <section
      aria-labelledby="cross-sell-heading"
      data-testid="cross-sell"
      className="flex min-w-0 flex-col gap-4"
    >
      <SectionTitle id="cross-sell-heading" title={t("goesWell")} className="min-w-0" />
      <ProductGrid products={products} locale={locale} t={tProduct} columns={3} headingLevel={3} />
    </section>
  );
}
