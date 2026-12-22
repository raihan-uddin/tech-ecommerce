import { cx, formatDate, formatPrice } from "@technova/ui";
import type { Locale } from "next-intl";
import { getTranslations } from "next-intl/server";
import { href } from "../../lib/catalog/categories.ts";
import { ALERTS_PANEL_LIMIT, type OwnAlert } from "../../lib/own-demand.ts";
import { routes } from "../../lib/routes.ts";
import { CartThumb } from "../cart/CartThumb.tsx";
import { AlertCancelButton } from "./AlertCancelButton.tsx";

const focus =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";

/**
 * The account dashboard's stock and price alerts (issue 789, part 3): the newest few with their
 * product, type, state and date, Cancel on the ones still waiting (back to the dashboard), and
 * "View all" for the alerts page. The page renders it only while the shop takes Notify me sign-ups
 * and the customer has alerts. Same words and states as the alerts page.
 */
export async function AlertsPanel({
  locale,
  alerts,
}: {
  locale: Locale;
  alerts: readonly OwnAlert[];
}) {
  const t = await getTranslations({ locale, namespace: "account" });
  const shown = alerts.slice(0, ALERTS_PANEL_LIMIT);
  return (
    <section
      aria-labelledby="alerts-panel"
      data-testid="alerts-panel"
      className="flex flex-col gap-3 rounded-card border border-line-default bg-surface-card p-5 max-md:p-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <h2 id="alerts-panel" className="text-h3 text-fg-primary">
          {t("alerts")}
        </h2>
        <a
          href={href(routes.accountAlerts, locale)}
          className={cx(
            "tap-target rounded-xs text-body font-semibold text-brand-primary-text hover:underline",
            focus,
          )}
        >
          {t("alertsViewAll")} →
        </a>
      </div>
      <ul className="flex flex-col divide-y divide-line-default">
        {shown.map((a) => {
          const name = a.product?.title ?? t("alertGone");
          const price = a.kind === "price";
          const waiting = a.status === "active";
          return (
            <li
              key={a.id}
              data-testid="alerts-panel-row"
              className="flex flex-wrap items-center gap-3 py-3 first:pt-0 last:pb-0"
            >
              <CartThumb src={a.product?.thumbnail ?? undefined} size={56} card />
              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  {a.product ? (
                    <a
                      href={href(`/${a.product.handle}`, locale)}
                      className={cx(
                        "rounded-xs text-body font-semibold text-fg-primary hover:underline",
                        focus,
                      )}
                    >
                      {name}
                    </a>
                  ) : (
                    <span className="text-body font-semibold text-fg-secondary">{name}</span>
                  )}
                  <span className="rounded-badge bg-brand-primary-soft px-2 py-0.75 text-caption font-semibold text-brand-primary-text">
                    {price ? t("priceAlertKind") : t("alertKind")}
                  </span>
                </p>
                <p className="text-caption text-fg-secondary">
                  {price
                    ? t("priceAlertNote", { price: formatPrice(a.target_amount ?? 0) })
                    : t("alertNote")}
                  {" · "}
                  {t("alertAddedOn", { date: formatDate(a.created_at, locale) })}
                </p>
              </div>
              <p
                data-testid="alerts-panel-status"
                className={cx(
                  "shrink-0 text-body-sm font-medium",
                  waiting ? "text-fg-secondary" : "text-status-success-text",
                )}
              >
                {waiting ? t("alertWaiting") : price ? t("priceAlertDone") : t("alertBack")}
              </p>
              {waiting ? (
                <AlertCancelButton
                  id={a.id}
                  kind={a.kind}
                  locale={locale}
                  returnTo="dashboard"
                  removeLabel={t("alertRemoveFor", { product: name })}
                  confirmPrompt={t("alertCancelConfirm")}
                  yesLabel={t("alertCancelYes")}
                  noLabel={t("alertCancelNo")}
                />
              ) : null}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
