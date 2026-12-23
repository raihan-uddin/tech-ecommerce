import { cx, formatPrice } from "@technova/ui";
import { IconBolt } from "@technova/ui/icons";
import type { Locale } from "next-intl";
import { href } from "../../lib/catalog/categories.ts";
import type { SaleBarOffer } from "../../lib/catalog/campaigns.ts";
import { formatDealEnd } from "../../lib/catalog/flash-deal.ts";
import { FlashDealGate } from "../home/FlashCountdown.tsx";
import { SaleBarClockLazy } from "./SaleBarClockLazy.tsx";

export interface SaleBarLabels {
  /** The bar's landmark name. */
  region: string;
  /** Title for the flash deal ("Flash Deals"). */
  flash: string;
  /** "ends in" before the clock. */
  endsIn: string;
  /** "{d}d : {h}h : {m}m". */
  clock: string;
  /** "Ends {date}, Bangladesh time" for screen readers. */
  endsAt: (date: string) => string;
  /** "Use code {code} — {off}". */
  code: (code: string, off: string) => string;
  /** "{amount} off" / "{n}% off". */
  offAmount: (amount: string) => string;
  offPercent: (n: string) => string;
}

/**
 * The Deals-first sale bar above the header (home layout C, Figma 140:4610, issue 362): what
 * really runs (the campaign or flash deal and its time left, and a public coupon code), one link
 * to it. On the accent colour of the palette; hidden by the browser at the end time, like the
 * flash deal. No offer, no bar.
 */
export function SaleBar({
  offer,
  locale,
  labels,
}: {
  offer: SaleBarOffer;
  locale: Locale;
  labels: SaleBarLabels;
}) {
  const title = offer.title
    ? (offer.title[locale] ?? offer.title.en)
    : offer.endsAt
      ? labels.flash
      : null;
  const coupon = offer.coupon
    ? labels.code(
        offer.coupon.code,
        offer.coupon.type === "fixed"
          ? labels.offAmount(formatPrice(offer.coupon.value))
          : labels.offPercent(String(offer.coupon.value)),
      )
    : null;
  const bar = (
    <aside aria-label={labels.region} data-testid="sale-bar" className="bg-brand-accent">
      <a
        href={href(offer.path, locale)}
        className={cx(
          "mx-auto flex min-h-11 max-w-page flex-wrap items-center justify-center gap-x-4 gap-y-0.5 px-gutter py-2 text-center text-body-sm text-brand-on-accent hover:underline md:py-3 md:text-body",
          "focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-on-accent",
        )}
      >
        {title ? (
          <span className="inline-flex items-center gap-1.5 font-bold md:text-body-lg md:font-extrabold">
            <IconBolt size={16} />
            {title}
            {offer.endsAt ? (
              <>
                <span className="font-semibold">{labels.endsIn}</span>
                <SaleBarClockLazy endsAt={offer.endsAt} template={labels.clock} />
                <span className="sr-only">
                  <time dateTime={offer.endsAt}>
                    {labels.endsAt(formatDealEnd(offer.endsAt, locale))}
                  </time>
                </span>
              </>
            ) : null}
          </span>
        ) : null}
        {coupon ? (
          offer.coupon?.endsAt ? (
            // A coupon that ends before the offer goes from an open tab at its own end (#1437).
            <FlashDealGate endsAt={offer.coupon.endsAt}>
              <span className="font-medium">{coupon}</span>
            </FlashDealGate>
          ) : (
            <span className="font-medium">{coupon}</span>
          )
        ) : null}
      </a>
    </aside>
  );
  // Hidden in the browser at the offer's end, or the coupon's for a coupon alone. The cached
  // page expires at the same moment (getSaleBar), so a fresh page has no bar either.
  const gate = offer.endsAt ?? offer.coupon?.endsAt;
  return gate ? <FlashDealGate endsAt={gate}>{bar}</FlashDealGate> : bar;
}
