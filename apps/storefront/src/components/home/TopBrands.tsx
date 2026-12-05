import { cx, formatNumber, SectionTitle } from "@technova/ui";
import type { HomeBrand } from "../../lib/home-sections.ts";

const focus =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";

/**
 * Top Brands (T-01 198:291, #144): up to 8 wordmark tiles from the live catalogue (active brands
 * with published products, ranked by product count). Each links to /brand/{handle}. No "View all"
 * link until a /brands index route exists. Hidden when no brands have products.
 */
export function TopBrands({
  title,
  brands,
  hrefOf,
  countLabel,
}: {
  title: string;
  brands: HomeBrand[];
  hrefOf: (handle: string) => string;
  countLabel: (count: number, formatted: string) => string;
}) {
  if (!brands.length) return null;
  return (
    <section aria-labelledby="home-top-brands" className="flex flex-col gap-4">
      <SectionTitle id="home-top-brands" title={title} />
      <ul className="grid grid-cols-2 gap-3 md:grid-cols-4 lg:grid-cols-8">
        {brands.map((brand) => (
          <li key={brand.handle}>
            <a
              href={hrefOf(brand.handle)}
              className={cx(
                "group flex min-h-20 flex-col items-center justify-center gap-1 rounded-card border border-line-default bg-surface-card px-3 py-4 text-center transition-colors",
                "hover:border-brand-primary hover:shadow-card",
                focus,
              )}
            >
              <span className="truncate text-body-lg font-bold text-fg-primary group-hover:text-brand-primary-text">
                {brand.name}
              </span>
              <span className="text-caption text-fg-muted tabular-nums">
                {countLabel(brand.count, formatNumber(brand.count))}
              </span>
            </a>
          </li>
        ))}
      </ul>
    </section>
  );
}
