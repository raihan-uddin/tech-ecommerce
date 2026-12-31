"use client";

import { Button, ButtonLink, formatPrice } from "@technova/ui";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useRef } from "react";
import type { PriceChanges } from "../../lib/checkout-price.ts";
import { localePath } from "../../i18n/alternates.ts";
import { routes } from "../../lib/routes.ts";

/** Old and new amount; the words are for screen readers, which skip the strike-through. */
function FromTo({ from, to }: { from: number; to: number }) {
  const t = useTranslations("checkout");
  return (
    <span className="shrink-0 text-right tabular-nums">
      <span className="sr-only">
        {t("priceFromTo", { from: formatPrice(from), to: formatPrice(to) })}
      </span>
      <span aria-hidden>
        <s className="text-fg-secondary">{formatPrice(from)}</s>{" "}
        <span className="font-semibold">{formatPrice(to)}</span>
      </span>
    </span>
  );
}

/**
 * Prices are not what the checkout page showed (issue 1814): old and new price per product, the
 * new total, and one button that orders at it. The button submits the checkout form around it,
 * whose fields hold what the shopper typed, so this also works without JavaScript.
 */
export function PriceChanged({
  changes,
  total,
  busy,
}: {
  changes: PriceChanges;
  /** Today's total for the choices on the page now. */
  total: number;
  busy: boolean;
}) {
  const t = useTranslations("checkout");
  const locale = useLocale();
  const ref = useRef<HTMLElement>(null);
  // It appears above the button that was pressed: bring it into view, and to a screen reader.
  useEffect(() => ref.current?.focus(), [changes]);
  // The shopper may pick a method with a fee while the notice is open: good news only while it is.
  const lower = changes.lower && (changes.was === undefined || total < changes.was);
  const row = "flex items-baseline justify-between gap-4";
  return (
    <section
      ref={ref}
      tabIndex={-1}
      aria-labelledby="price-changed"
      data-testid="price-changed"
      className="col-span-full flex scroll-mt-4 flex-col gap-4 rounded-card border border-line-default bg-surface-card p-4 text-body text-fg-primary outline-none md:p-6"
    >
      <div className="flex flex-col gap-1">
        <h2 id="price-changed" className="text-h3">
          {t(lower ? "priceLowerTitle" : "priceChangedTitle")}
        </h2>
        <p className="text-fg-secondary">{t(lower ? "priceLowerText" : "priceChangedText")}</p>
      </div>
      <ul className="flex flex-col gap-2">
        {changes.lines.map((l, i) => (
          <li key={i} className={row}>
            <span className="min-w-0 wrap-anywhere">{l.title}</span>
            <FromTo from={l.from} to={l.to} />
          </li>
        ))}
        {changes.delivery ? (
          <li className={row}>
            <span>{t("delivery")}</span>
            <FromTo {...changes.delivery} />
          </li>
        ) : null}
        {changes.coupon ? <li>{t("priceCouponGone", { code: changes.coupon })}</li> : null}
        <li className={`${row} border-t border-line-default pt-2 font-semibold`}>
          <span>{t("priceNewTotal")}</span>
          {changes.was === undefined || changes.was === total ? (
            <span className="tabular-nums">{formatPrice(total)}</span>
          ) : (
            <FromTo from={changes.was} to={total} />
          )}
        </li>
      </ul>
      <div className="flex flex-col gap-3 md:flex-row">
        <Button type="submit" variant="accent" size="lg" loading={busy} disabled={busy}>
          {t("priceConfirm", { total: formatPrice(total) })}
        </Button>
        <ButtonLink href={localePath(routes.cart, locale)} variant="secondary" size="lg">
          {t("priceBackToCart")}
        </ButtonLink>
      </div>
    </section>
  );
}
