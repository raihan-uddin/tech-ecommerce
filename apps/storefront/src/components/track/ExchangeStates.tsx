import { cx, formatDate } from "@technova/ui";
import { useTranslations, type Locale } from "next-intl";
import { parcelText, type Exchange } from "../../lib/orders.ts";
import { CourierStatusLine } from "./CourierStatusLine.tsx";
import { ParcelEvents } from "./ParcelEvents.tsx";

/**
 * The accepted exchanges of an order (issue 2098), on the account order page and in the guest
 * lookup: what the customer returns, and the replacement with the state of each of its parcels. The
 * guest reads no product names (the backend sends none). Nothing here speaks of money: that is
 * in the totals of the order page.
 */
export function ExchangeStates({ exchanges, locale }: { exchanges: Exchange[]; locale: Locale }) {
  const t = useTranslations("exchange");
  const tAccount = useTranslations("account");
  if (!exchanges.length) return null;
  return (
    <ul data-testid="exchange-states" className="flex flex-col gap-3">
      {exchanges.map((e, n) => {
        const total = e.to_return.reduce((sum, i) => sum + i.quantity, 0);
        const received = e.to_return.reduce((sum, i) => sum + i.received, 0);
        const due = total - received;
        const units = e.replacement.reduce((sum, i) => sum + i.quantity, 0);
        return (
          <li key={n} className="flex flex-col gap-1 text-body text-fg-secondary">
            <span className="font-semibold text-fg-primary">
              {t(e.type === "claim" ? "begunClaim" : "begun", {
                date: formatDate(e.begun_at, locale),
              })}
            </span>
            {due > 0 ? (
              e.to_return.every((i) => i.title) ? (
                e.to_return
                  .filter((i) => i.received < i.quantity)
                  .map((i) => (
                    <span key={i.item_id}>
                      {t("returnNamed", { title: i.title!, count: i.quantity - i.received })}
                    </span>
                  ))
              ) : (
                <span>
                  {due === 1
                    ? t(e.type === "claim" ? "returnClaimOne" : "returnOne")
                    : t(e.type === "claim" ? "returnClaimMany" : "returnMany", { count: due })}
                </span>
              )
            ) : null}
            {total > 0 && due <= 0 ? (
              <span>{t(total === 1 ? "receivedOne" : "receivedMany")}</span>
            ) : received > 0 ? (
              <span>{t("receivedPart", { count: received, total })}</span>
            ) : null}
            {e.replacement.every((i) => i.title) ? (
              e.replacement.map((i) => (
                <span key={i.item_id} className="mt-1 text-fg-primary">
                  {t("replacementNamed", { title: i.title!, count: i.quantity })}
                </span>
              ))
            ) : (
              <span className="mt-1 text-fg-primary">{t("replacement", { count: units })}</span>
            )}
            <ul className="flex flex-col gap-2">
              {e.parcels.map((p, i) => (
                <li
                  key={i}
                  data-testid="replacement-parcel"
                  className="flex flex-wrap items-center gap-x-3 gap-y-1"
                >
                  <span>{t(`parcel.${parcelText(p)}`)}</span>
                  {p.courier && !p.own_delivery ? (
                    <span>{tAccount("courier", { name: p.courier })}</span>
                  ) : null}
                  {p.tracking_number ? (
                    <span className="tabular-nums">
                      {tAccount("trackingNumber", { number: p.tracking_number })}
                    </span>
                  ) : null}
                  {p.tracking_url ? (
                    <a
                      href={p.tracking_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className={cx(
                        "rounded-xs font-semibold text-brand-primary-text underline",
                        "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring",
                      )}
                    >
                      {tAccount("trackOnCourier")}
                      <span className="sr-only"> ({tAccount("newTab")})</span>
                    </a>
                  ) : null}
                  <CourierStatusLine shipment={p} locale={locale} />
                  <ParcelEvents shipment={p} locale={locale} />
                </li>
              ))}
              {e.waiting > 0 ? (
                <li data-testid="replacement-parcel">
                  {t(
                    `parcel.${e.pickup ? (e.pickup_ready ? "pickupReady" : "pickupWaiting") : "waiting"}`,
                  )}
                </li>
              ) : null}
            </ul>
          </li>
        );
      })}
    </ul>
  );
}
