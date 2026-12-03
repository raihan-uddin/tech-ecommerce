import { cx } from "@technova/ui";
import { IconCheck } from "@technova/ui/icons";
import { useTranslations, type Locale } from "next-intl";
import {
  formatDateTime,
  type OrderStatus,
  type Shipment,
  type TimelineStep,
} from "../../lib/orders.ts";

const focus =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";

/**
 * Shipment timeline and courier lines (#238; F-27 252:50857, M20 136:614), shared by the account
 * order page and the guest lookup on /track-order (#710). No "use client": it renders on the
 * server in the account page and in the browser inside the lookup form, which passes the
 * "account" messages listed in TRACKING_MESSAGE_KEYS to its NextIntlClientProvider.
 */
export function TrackingTimeline({
  steps,
  shipments,
  status,
  pickup,
  locale,
}: {
  steps: TimelineStep[];
  shipments: Shipment[];
  status: OrderStatus;
  pickup: boolean;
  locale: Locale;
}) {
  const t = useTranslations("account");
  return (
    <>
      <ol className="flex flex-col">
        {steps.map((s, i) => (
          <li
            key={s.key}
            data-testid="timeline-step"
            data-done={s.done}
            className="relative flex gap-3.5 pb-5 last:pb-0"
          >
            {i < steps.length - 1 ? (
              <span
                aria-hidden
                className={cx(
                  "absolute top-6 bottom-0 left-3 w-0.5 -translate-x-1/2",
                  steps[i + 1]!.done ? "bg-status-success" : "bg-line-default",
                )}
              />
            ) : null}
            <span
              aria-hidden
              className={cx(
                "flex size-6 shrink-0 items-center justify-center rounded-full",
                s.done
                  ? "bg-status-success text-status-on-success"
                  : "border border-line-strong bg-surface-page",
              )}
            >
              {s.done ? <IconCheck size={16} /> : null}
            </span>
            <p className="flex flex-col gap-0.5">
              <span
                className={cx(
                  "text-body font-semibold",
                  s.done ? "text-fg-primary" : "text-fg-secondary",
                )}
              >
                {t(`step.${s.key}`)}
                <span className="sr-only">: {s.done ? t("done") : t("pending")}</span>
              </span>
              {s.done && s.at ? (
                <time dateTime={s.at} className="text-caption text-fg-secondary">
                  {formatDateTime(s.at, locale)}
                </time>
              ) : null}
            </p>
          </li>
        ))}
      </ol>

      {shipments.length ? (
        <ul
          aria-label={t("shipments")}
          className="flex flex-col gap-3 border-t border-line-default pt-4"
        >
          {shipments.map((s, i) => (
            <li
              key={i}
              data-testid="shipment"
              className="flex flex-wrap items-center gap-x-4 gap-y-1 text-body text-fg-primary"
            >
              {s.courier ? <span>{t("courier", { name: s.courier })}</span> : null}
              {s.tracking_number ? (
                <span className="font-semibold tabular-nums">
                  {t("trackingNumber", { number: s.tracking_number })}
                </span>
              ) : null}
              {s.tracking_url ? (
                <a
                  href={s.tracking_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={cx(
                    "rounded-xs font-semibold text-brand-primary-text underline",
                    focus,
                  )}
                >
                  {t("trackOnCourier")}
                  <span className="sr-only"> ({t("newTab")})</span>
                </a>
              ) : null}
            </li>
          ))}
        </ul>
      ) : status === "cancelled" || status === "delivered" ? null : (
        <p className="border-t border-line-default pt-4 text-body text-fg-secondary">
          {pickup ? t("pickupNote") : t("noShipmentYet")}
        </p>
      )}
    </>
  );
}
