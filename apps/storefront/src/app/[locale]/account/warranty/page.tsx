import { ButtonLink, cx, EmptyState } from "@technova/ui";
import { IconPlus, IconShield } from "@technova/ui/icons";
import type { Metadata } from "next";
import type { Locale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { AccountShell } from "../../../../components/account/AccountShell.tsx";
import { listWarranty, requireCustomer } from "../../../../lib/account.ts";
import { withQuery } from "../../../../lib/auth.ts";
import { href } from "../../../../lib/catalog/categories.ts";
import { linkablePages } from "../../../../lib/data/cms-pages.ts";
import { routes } from "../../../../lib/routes.ts";
import { dhakaDay, formatDay, sortRows, warrantyState } from "../../../../lib/warranty.ts";

// Reads the request (cookies), so it is never cached; see lib/static-params.ts (issue 1098).
export const dynamic = "force-dynamic";

// Warranty & Service /account/warranty (issue 925, owner 21 Dec; F-34 252:54386, no phone frame:
// rows wrap). "My products under warranty" lists the products of the customer's delivered orders
// that carry a warranty, counted from the delivery day (lib/warranty.ts). Claims are made through
// the contact form: there is no claims backend, so F-34's "Active claims" card is left out, and
// no serial numbers are recorded, so the "SN:" line shows the order and the days instead.

type Props = PageProps<"/[locale]/account/warranty">;

const focus =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";

/** F-34: green while covered, amber in the last days, muted once expired. */
const tone = {
  active: "text-status-success-text",
  soon: "text-status-warning-text",
  expired: "text-fg-muted",
} as const;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale: locale as Locale, namespace: "account" });
  return { title: t("warranty"), robots: { index: false, follow: false } };
}

export default async function WarrantyPage({ params, searchParams }: Props) {
  const locale = (await params).locale as Locale;
  setRequestLocale(locale);
  const here = withQuery(routes.accountWarranty, await searchParams);
  const customer = await requireCustomer(locale, here);
  const [t, rows] = await Promise.all([
    getTranslations({ locale, namespace: "account" }),
    listWarranty(locale, here),
  ]);
  const now = new Date();
  // A claim goes through the contact form: no button while the shop has no such page.
  // The form opens on the warranty topic, and a product's own button names its order and the
  // product too (issue 2113).
  const contact = (await linkablePages(locale))("contact") ? href(routes.contact, locale) : null;
  const claimFor = (about: Record<string, string> = {}) =>
    `${contact}?${new URLSearchParams({ topic: "warranty", ...about })}#contact-form-title`;
  const claim = contact ? claimFor() : null;

  return (
    <AccountShell locale={locale} customer={customer} active="warranty">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h1 className="text-h1 text-fg-primary">{t("warranty")}</h1>
          <p className="text-body text-fg-secondary">{t("warrantyIntro")}</p>
        </div>
        {claim ? (
          <ButtonLink href={claim}>
            <IconPlus size={16} />
            {t("warrantyNew")}
          </ButtonLink>
        ) : null}
      </header>

      {rows.length ? (
        <section
          aria-labelledby="warranty-products"
          className="overflow-hidden rounded-card border border-line-default bg-surface-card"
        >
          <h2
            id="warranty-products"
            className="bg-surface-page px-5 py-3.5 text-body font-semibold text-fg-primary"
          >
            {t("warrantyProducts")}
          </h2>
          <ul>
            {sortRows(rows, now).map((row) => {
              const state = warrantyState(row.end, now);
              const name =
                row.quantity > 1
                  ? t("warrantyQty", { n: String(row.quantity), product: row.title })
                  : row.title;
              return (
                <li
                  key={row.id}
                  data-testid="warranty-row"
                  className="flex flex-wrap items-center gap-x-4 gap-y-1 px-5 py-3.5"
                >
                  <div className="flex min-w-0 flex-1 flex-col gap-0.5 max-md:basis-full">
                    {row.handle ? (
                      <a
                        href={href(`/${row.handle}`, locale)}
                        className={cx(
                          "self-start rounded-xs text-body font-medium text-fg-primary hover:underline",
                          focus,
                        )}
                      >
                        {name}
                      </a>
                    ) : (
                      <span className="text-body font-medium text-fg-primary">{name}</span>
                    )}
                    <p className="text-caption text-fg-muted">
                      <a
                        href={href(`${routes.accountOrders}/${row.orderId}`, locale)}
                        className={cx("rounded-xs hover:underline", focus)}
                      >
                        {t("warrantyCaption", {
                          order: String(row.displayId),
                          date: formatDay(dhakaDay(row.deliveredAt), locale),
                          end: formatDay(row.end, locale),
                        })}
                      </a>
                    </p>
                  </div>
                  <p
                    data-testid="warranty-state"
                    className={cx(
                      "text-body font-medium whitespace-nowrap max-md:flex-1",
                      tone[state.kind],
                    )}
                  >
                    {state.kind === "active"
                      ? t("warrantyActive", {
                          end: formatDay(row.end, locale, true),
                          count: state.months,
                          n: String(state.months),
                        })
                      : state.kind === "expired"
                        ? t("warrantyExpired")
                        : state.days === 0
                          ? t("warrantyToday")
                          : t("warrantySoon", { count: state.days, n: String(state.days) })}
                  </p>
                  {state.kind === "expired" || !claim ? null : (
                    <ButtonLink
                      href={claimFor({ order: String(row.displayId), product: row.title })}
                      variant="ghost"
                      aria-label={t("warrantyClaimFor", { product: row.title })}
                    >
                      {t("warrantyClaim")}
                    </ButtonLink>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      ) : (
        <EmptyState
          className="rounded-card border border-line-default bg-surface-card"
          icon={<IconShield size={24} />}
          title={t("noWarrantyTitle")}
          description={t("noWarrantyText")}
        />
      )}
    </AccountShell>
  );
}
