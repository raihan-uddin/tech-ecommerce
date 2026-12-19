import { ButtonLink } from "@technova/ui";
import type { Locale } from "next-intl";
import type { GaList } from "../../lib/analytics.ts";
import type { HomeTab } from "../../lib/home-tabs.ts";
import { ProductGrid, type ProductT } from "../ProductGrid.tsx";

/**
 * One home product tab's panel: its cards, and under a category tab the link to the whole
 * category. The page renders "All" with it; a category tab's panel comes from the same component
 * when it is opened (actions/home-tabs.tsx), so both look the same.
 */
export function HomeTabPanel({
  tab,
  locale,
  t,
  priorityCount = 0,
  gaList,
}: {
  tab: HomeTab;
  locale: Locale;
  t: ProductT;
  priorityCount?: number;
  gaList?: GaList;
}) {
  const grid = (
    <ProductGrid
      products={tab.products}
      locale={locale}
      t={t}
      priorityCount={priorityCount}
      {...(gaList ? { gaList } : {})}
    />
  );
  return tab.more ? (
    // The grid keeps the section's width whatever its cards hold; only the link is centred.
    <div className="flex flex-col gap-5">
      {grid}
      <ButtonLink href={tab.more.href} variant="secondary" className="self-center">
        {tab.more.label}
      </ButtonLink>
    </div>
  ) : (
    grid
  );
}
