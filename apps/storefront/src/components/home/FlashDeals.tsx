import { formatNumber } from "@technova/ui";
import { IconBolt, IconChevronRight } from "@technova/ui/icons";
import type { Locale } from "next-intl";
import type { getTranslations } from "next-intl/server";
import { href } from "../../lib/catalog/categories.ts";
import {
  formatDealEnd,
  type ClaimedSummary,
  type FlashDeal,
} from "../../lib/catalog/flash-deal.ts";
import { routes } from "../../lib/routes.ts";
import { ProductGrid, type ProductT } from "../ProductGrid.tsx";
import { FlashCountdown, FlashDealGate } from "./FlashCountdown.tsx";

type HomeT = Awaited<ReturnType<typeof getTranslations<"home">>>;

// One row (T-01 198:167): five cards from xl, four from lg, three on tablets.
const ROW = 5;

/**
 * "62% claimed · 760 left" (T-01 198:163), from the deal quantities staff entered and the units
 * really ordered. Rendered only with a summary: no quantity, no bar.
 */
export function ClaimedBar({
  claimed,
  t,
  className,
}: {
  claimed: ClaimedSummary;
  t: HomeT;
  className?: string;
}) {
  // Nothing left: "All claimed", never "0 left". The deal price may still sell (the quantity is
  // not a cap), so a zero would claim a scarcity the shop does not enforce.
  const text =
    claimed.left > 0
      ? t("flashClaimed", { percent: String(claimed.percent), left: formatNumber(claimed.left) })
      : t("flashAllClaimed");
  return (
    <div
      data-testid="flash-claimed"
      className={["flex items-center gap-3", className].filter(Boolean).join(" ")}
    >
      <div
        role="progressbar"
        aria-label={t("flashClaimedLabel")}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={claimed.percent}
        aria-valuetext={text}
        className="h-2 min-w-0 flex-1 overflow-hidden rounded-full bg-line-default"
      >
        <div
          className="h-full rounded-full bg-brand-accent"
          style={{ width: `${claimed.percent}%` }}
        />
      </div>
      <p className="shrink-0 text-body-sm font-semibold text-brand-accent-text tabular-nums">
        {text}
      </p>
    </div>
  );
}

/** Countdown labels from the `home` messages. */
export const countdownLabels = (t: HomeT) => ({
  endsIn: t("flashEndsIn"),
  hours: t("flashHours"),
  minutes: t("flashMinutes"),
  seconds: t("flashSeconds"),
});

/**
 * Home Flash Deals (T-01 198:144, TM-01 198:10595 and 198:10598; issue 1073): the live deal's
 * countdown, claimed bar and first products, with a link to every deal product. Rendered only
 * while a deal is live ("no deal, no section") and hidden in the browser at the end time.
 * Phones follow TM-01: a title row with the time left and a row of cards to swipe, no bar.
 */
export function FlashDeals({
  deal,
  locale,
  t,
  tProduct,
}: {
  deal: FlashDeal;
  locale: Locale;
  t: HomeT;
  tProduct: ProductT;
}) {
  const labels = countdownLabels(t);
  return (
    <FlashDealGate endsAt={deal.endsAt}>
      <section
        aria-labelledby="home-flash"
        data-testid="flash-deals"
        className="flex flex-col gap-4 md:gap-5 md:rounded-2xl md:border-2 md:border-brand-accent md:bg-surface-card md:p-6"
      >
        <div className="flex items-center gap-2 md:gap-4">
          <IconBolt size={28} className="text-fg-primary max-md:size-5.25" />
          <h2
            id="home-flash"
            className="text-h3 font-bold text-fg-primary max-md:min-w-0 max-md:flex-1 md:text-h2"
          >
            {t("flashDeals")}
            <FlashCountdown
              endsAt={deal.endsAt}
              variant="inline"
              labels={labels}
              className="md:hidden"
            />
          </h2>
          {/* What the ticking digits say, once and in words. */}
          <p className="sr-only">
            <time dateTime={deal.endsAt}>
              {t("flashEndsAt", { date: formatDealEnd(deal.endsAt, locale) })}
            </time>
          </p>
          <FlashCountdown
            endsAt={deal.endsAt}
            variant="boxes"
            labels={labels}
            className="max-md:hidden"
          />
          <a
            href={href(routes.deals, locale)}
            className="tap-target inline-flex shrink-0 items-center gap-1 rounded-xs text-body-sm font-semibold text-brand-primary-text hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring md:ms-auto md:text-body"
          >
            <span aria-hidden="true" className="md:hidden">
              {t("all")}
            </span>
            <span className="max-md:sr-only">{t("flashViewAll")}</span>
            <IconChevronRight size={16} className="max-md:hidden" />
          </a>
        </div>
        {deal.claimed ? (
          <ClaimedBar claimed={deal.claimed} t={t} className="max-md:hidden" />
        ) : null}
        <ProductGrid
          products={deal.products.slice(0, ROW)}
          locale={locale}
          t={tProduct}
          className="max-md:-mx-gutter max-md:flex max-md:overflow-x-auto max-md:px-gutter max-md:pb-1 md:max-lg:[&>li:nth-child(n+4)]:hidden lg:max-xl:[&>li:nth-child(n+5)]:hidden max-md:[&>li]:w-43 max-md:[&>li]:shrink-0"
        />
      </section>
    </FlashDealGate>
  );
}
