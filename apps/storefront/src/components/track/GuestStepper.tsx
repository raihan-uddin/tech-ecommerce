import { cx } from "@technova/ui";
import { IconCheck } from "@technova/ui/icons";
import { useTranslations, type Locale } from "next-intl";
import {
  courierStatusOf,
  formatDateTime,
  type OrderStatus,
  type Shipment,
  type TimelineStep,
} from "../../lib/orders.ts";

const focus =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";

/**
 * Horizontal stepper for the guest lookup (252:51414). Circles are 28 px (size-7).
 * The steps are the ones the backend records (placed, then shipped or ready, then
 * delivered or collected), plus packed and out for delivery once staff set them (issue 789).
 */
export function GuestStepper({
  steps,
  shipments,
  status,
  pickup,
  locale,
  eta,
}: {
  steps: TimelineStep[];
  shipments: Shipment[];
  status: OrderStatus;
  pickup: boolean;
  locale: Locale;
  /** The estimated delivery day, already formatted (etaDate); none on older orders (issue 789). */
  eta?: string | null;
}) {
  const t = useTranslations("account");
  const last = steps.length - 1;
  return (
    <div className="flex flex-col gap-4">
      {shipments.length ? (
        <ul aria-label={t("shipments")} className="flex flex-col gap-2">
          {shipments.map((s, i) => {
            const courier = courierStatusOf(s);
            return (
              <li
                key={i}
                data-testid="shipment"
                className="flex flex-wrap items-center gap-x-4 gap-y-1 text-body text-fg-secondary"
              >
                {s.courier ? <span>{t("courier", { name: s.courier })}</span> : null}
                {s.tracking_number ? (
                  <span className="font-semibold text-fg-primary tabular-nums">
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
                {/* What the courier last reported (issue 1619); nothing for a parcel booked by hand. */}
                {courier ? (
                  <span data-testid="courier-status" className="basis-full">
                    {t("courierStatusLine", { status: t(`courierStatus.${courier.status}`) })}
                    {courier.at ? (
                      <>
                        {" · "}
                        <time dateTime={courier.at}>
                          {t("courierStatusAt", { time: formatDateTime(courier.at, locale) })}
                        </time>
                      </>
                    ) : null}
                  </span>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : status === "cancelled" || status === "delivered" ? null : (
        <p className="text-body text-fg-secondary">
          {pickup ? t("pickupNote") : t("noShipmentYet")}
        </p>
      )}
      <ol className="flex items-start" aria-label={t("tracking")}>
        {steps.map((s, i) => {
          const next = steps[i + 1];
          return (
            <li
              key={s.key}
              data-testid="timeline-step"
              data-done={s.done}
              className="flex min-w-0 flex-1 flex-col items-center"
            >
              <div className="flex w-full items-center">
                <span
                  aria-hidden
                  className={cx(
                    "h-0.5 flex-1",
                    i === 0 ? "opacity-0" : s.done ? "bg-status-success" : "bg-line-default",
                  )}
                />
                <span
                  aria-hidden
                  className={cx(
                    "flex size-7 shrink-0 items-center justify-center rounded-full",
                    s.done
                      ? "bg-status-success text-status-on-success"
                      : "bg-line-default text-fg-muted",
                  )}
                >
                  {s.done ? <IconCheck size={16} /> : null}
                </span>
                <span
                  aria-hidden
                  className={cx(
                    "h-0.5 flex-1",
                    i === last ? "opacity-0" : next?.done ? "bg-status-success" : "bg-line-default",
                  )}
                />
              </div>
              <p className="mt-2 px-1 text-center text-caption font-medium text-fg-primary">
                {t(`step.${s.key}`)}
                <span className="sr-only">: {s.done ? t("done") : t("pending")}</span>
                {s.done && s.at ? (
                  <time dateTime={s.at} className="mt-0.5 block font-normal text-fg-secondary">
                    {formatDateTime(s.at, locale)}
                  </time>
                ) : null}
              </p>
            </li>
          );
        })}
      </ol>
      {eta ? (
        <p data-testid="eta" className="text-body font-semibold text-fg-primary">
          {t("eta", { date: eta })}
        </p>
      ) : null}
    </div>
  );
}
