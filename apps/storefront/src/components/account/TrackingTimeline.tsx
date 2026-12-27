import { cx } from "@technova/ui";
import { IconCheck } from "@technova/ui/icons";
import { useTranslations, type Locale } from "next-intl";
import type { ReactNode } from "react";
import {
  formatDateTime,
  type OrderStatus,
  type Shipment,
  type TimelineStep,
} from "../../lib/orders.ts";
import { CourierStatusLine } from "../track/CourierStatusLine.tsx";
import { ParcelEvents } from "../track/ParcelEvents.tsx";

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
  title,
  eta,
  didNotArrive,
}: {
  steps: TimelineStep[];
  shipments: Shipment[];
  status: OrderStatus;
  pickup: boolean;
  locale: Locale;
  /** The estimated delivery day, already formatted (etaDate); none on older orders (issue 789). */
  eta?: string | null;
  /** The last parcel came back or is lost, and no other one is packed yet (issue 1965). */
  didNotArrive?: boolean;
  /** Card heading. The courier line sits on its right (F-27). Omit on the guest lookup. */
  title?: ReactNode;
}) {
  const t = useTranslations("account");
  const rows = shipments.filter(
    (s) => s.courier || s.tracking_number || s.tracking_url || s.events?.length,
  );
  return (
    <div className="flex flex-col gap-4">
      {title || rows.length ? (
        <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1">
          {title}
          {rows.length ? (
            <ul
              aria-label={t("shipments")}
              className="ml-auto flex min-w-0 flex-col items-end gap-1"
            >
              {rows.map((s, i) => {
                const line = [
                  s.own_delivery
                    ? t("ownDelivery")
                    : s.courier
                      ? t("courier", { name: s.courier })
                      : null,
                  s.tracking_number ? t("trackingNumber", { number: s.tracking_number }) : null,
                ]
                  .filter(Boolean)
                  .join(" · ");
                return (
                  <li
                    key={i}
                    data-testid="shipment"
                    className="flex flex-col items-end gap-1 text-right text-body text-fg-secondary"
                  >
                    <div className="flex flex-wrap items-center justify-end gap-x-3 gap-y-1">
                      {line ? <span>{line}</span> : null}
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
                    </div>
                    <CourierStatusLine shipment={s} locale={locale} />
                    <ParcelEvents shipment={s} locale={locale} />
                  </li>
                );
              })}
            </ul>
          ) : null}
        </div>
      ) : null}
      <ol className="flex flex-col">
        {steps.map((s, i) => (
          <li
            key={s.key}
            data-testid="timeline-step"
            data-done={s.done}
            className={cx("flex gap-3.5", i < steps.length - 1 && "min-h-track-step")}
          >
            <span className="flex w-3.5 shrink-0 flex-col items-center md:w-6">
              <span
                aria-hidden
                className={cx(
                  "flex size-3.5 shrink-0 items-center justify-center rounded-full md:size-6",
                  s.done
                    ? "bg-status-success text-status-on-success"
                    : "border border-line-strong bg-surface-page",
                )}
              >
                {s.done ? (
                  <>
                    <IconCheck size={12} className="md:hidden" />
                    <IconCheck size={16} className="hidden md:block" />
                  </>
                ) : null}
              </span>
              {i < steps.length - 1 ? (
                <span
                  aria-hidden
                  className={cx(
                    "w-0.5 flex-1",
                    steps[i + 1]!.done ? "bg-status-success" : "bg-line-default",
                  )}
                />
              ) : null}
            </span>
            <p className="flex min-w-0 flex-col gap-0.5">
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

      {eta ? (
        <p data-testid="eta" className="text-body font-semibold text-fg-primary">
          {t("eta", { date: eta })}
        </p>
      ) : null}

      {didNotArrive ? (
        <p data-testid="did-not-arrive" className="text-body text-fg-primary">
          {t("parcelDidNotArrive")}
        </p>
      ) : shipments.length || status === "cancelled" || status === "delivered" ? null : (
        <p className="text-body text-fg-secondary">
          {pickup ? t("pickupNote") : t("noShipmentYet")}
        </p>
      )}
    </div>
  );
}
