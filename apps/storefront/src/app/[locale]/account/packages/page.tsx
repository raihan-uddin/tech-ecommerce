import { Button, ButtonLink, cx, EmptyState, formatDate, formatPrice, Price } from "@technova/ui";
import { IconCpu, IconPlus } from "@technova/ui/icons";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import type { Locale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { AccountShell } from "../../../../components/account/AccountShell.tsx";
import { FocusedStatus } from "../../../../components/account/FocusedStatus.tsx";
import { PackageDeleteButton } from "../../../../components/account/PackageDeleteButton.tsx";
import { PendingSubmit } from "../../../../components/account/PendingSubmit.tsx";
import { listSavedPackages, requireCustomer } from "../../../../lib/account.ts";
import { withQuery } from "../../../../lib/auth.ts";
import {
  addSavedPackage,
  quotePackage,
  renamePackage,
  sharePackage,
} from "../../../../lib/actions/builder-account.ts";
import {
  asksDoor,
  deltaDirection,
  editHref,
  lineSummary,
  requestedSummary,
} from "../../../../lib/builder/account-view.ts";
import { anyBuilderOn, builderOn } from "../../../../lib/builder/server.ts";
import { href } from "../../../../lib/catalog/categories.ts";
import { routes } from "../../../../lib/routes.ts";
import { ActionForm } from "../../../../components/ActionForm.tsx";

// Reads the request (cookies or query), so it is never cached; see lib/static-params.ts (issue 1098).
export const dynamic = "force-dynamic";

// Saved Packages /account/packages (issue 925; F-30 252:52383, no phone frame: cards wrap). The
// customer's saved builder packages, priced again now: compatibility, the change since saved,
// the open quotation, and Edit (the builder on Review), Get Quote, Add to Cart, Rename and Delete.
// Off (404) while the package builder is off. F-30's photo tile has no photo to show (a package
// has many parts), so it shows the builder icon. "Share" opens the package's read-only link
// (issue 600); the price-drop note (issue 484) has nothing behind it yet and is left out.

type Props = PageProps<"/[locale]/account/packages">;

const focus =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";
const ERRORS = [
  "name",
  "gone",
  "unavailable",
  "not_ready",
  "package_deleted",
  "package_changed",
  "limit",
  "busy",
  "cart",
  "share_limit",
] as const;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale: locale as Locale, namespace: "account" });
  return { title: t("packages"), robots: { index: false, follow: false } };
}

export default async function PackagesPage({ params, searchParams }: Props) {
  const locale = (await params).locale as Locale;
  setRequestLocale(locale);
  if (!(await anyBuilderOn())) notFound();
  const query = await searchParams;
  const here = withQuery(routes.accountPackages, query);
  const customer = await requireCustomer(locale, here);
  const [cctv, t, tProduct, read] = await Promise.all([
    builderOn(),
    getTranslations({ locale, namespace: "account" }),
    getTranslations({ locale, namespace: "product" }),
    listSavedPackages(locale, here),
  ]);
  if (read.status === "off") notFound();
  const done = query.done === "renamed" || query.done === "deleted" ? query.done : null;
  const error = ERRORS.find((e) => e === query.error) ?? null;
  const packages = read.status === "ok" ? read.data : [];

  return (
    <AccountShell
      locale={locale}
      customer={customer}
      active="packages"
      lead={
        <header className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-col gap-1">
            <h1 className="text-h1 text-fg-primary">{t("packages")}</h1>
            <p className="text-body text-fg-secondary">{t("packagesIntro")}</p>
          </div>
          <ButtonLink href={href(`${routes.builder}/${cctv ? "cctv" : "security"}`, locale)}>
            <IconPlus size={16} />
            {t("packagesNew")}
          </ButtonLink>
        </header>
      }
    >
      {done || error ? (
        <FocusedStatus
          className={cx(
            "self-start rounded-xs text-body font-medium",
            error ? "text-status-danger-text" : "text-fg-primary",
            focus,
          )}
        >
          {error
            ? t(`accountError.${error}`)
            : t(done === "renamed" ? "packageRenamed" : "packageDeleted")}
        </FocusedStatus>
      ) : null}

      {read.status === "unavailable" ? (
        <p
          role="alert"
          data-testid="packages-unavailable"
          className="text-body text-status-danger-text"
        >
          {t("loadFailed")}
        </p>
      ) : packages.length ? (
        <ul className="flex flex-col gap-5 max-md:gap-3">
          {packages.map((pkg) => {
            // null: today's price is not known, so what was saved is shown, without an amount.
            const { current } = pkg;
            const ok = current?.status === "ok";
            // A fire or escape door is asked about first: quote, link and cart are in the builder.
            const ready = ok && !asksDoor(pkg);
            // A price change only means something between two complete packages.
            const direction =
              ok && pkg.saved.status === "ok" ? deltaDirection(current.delta) : null;
            const quote = pkg.quotation;
            return (
              <li
                key={pkg.id}
                data-testid="package-row"
                className="flex flex-wrap items-center gap-4 rounded-card border border-line-default bg-surface-card p-5 max-md:rounded-card-phone max-md:p-4"
              >
                {/* F-30's 80 px tile; a package has no single photo. */}
                <span
                  aria-hidden
                  className="flex size-20 shrink-0 items-center justify-center rounded-lg bg-surface-page text-brand-primary max-md:size-14"
                >
                  <IconCpu size={28} />
                </span>
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="text-h3 font-semibold text-fg-primary">{pkg.name}</span>
                    <span
                      data-testid="package-status"
                      className={cx(
                        "inline-flex rounded-badge px-2 py-0.75 text-caption font-semibold",
                        ok
                          ? "bg-status-success text-status-on-success"
                          : "bg-line-strong text-fg-primary",
                      )}
                    >
                      {ok ? t("packageCompatible") : t("packageDraft")}
                    </span>
                  </p>
                  <p className="line-clamp-2 text-body text-fg-secondary">
                    {lineSummary((current ?? pkg.saved).lines)}
                  </p>
                  {current?.requested?.length ? (
                    <p data-testid="package-requested" className="text-caption text-fg-secondary">
                      {t("requestedItems", { items: requestedSummary(current.requested) })}
                    </p>
                  ) : null}
                  {ready ? null : (
                    <p data-testid="package-note" className="text-caption text-fg-secondary">
                      {t(!current ? "packageNoPrice" : ok ? "packageDoorNote" : "packageDraftNote")}
                    </p>
                  )}
                  {direction ? (
                    <p
                      data-testid="package-delta"
                      className={cx(
                        "text-caption font-semibold tabular-nums",
                        direction === "down"
                          ? "text-status-success-text"
                          : "text-status-danger-text",
                      )}
                    >
                      {t(direction === "down" ? "packageDown" : "packageUp", {
                        amount: formatPrice(Math.abs(current!.delta)),
                      })}
                    </p>
                  ) : null}
                  {quote ? (
                    <p className="text-caption text-fg-secondary">
                      <a
                        href={href(routes.accountQuotations, locale)}
                        className={cx("rounded-xs hover:underline", focus)}
                      >
                        {quote.status === "accepted"
                          ? t("packageQuoteAccepted", { number: quote.number })
                          : t("packageQuote", {
                              number: quote.number,
                              date: formatDate(quote.expires_at, locale),
                            })}
                      </a>
                    </p>
                  ) : null}
                  <div className="flex flex-wrap items-center gap-x-4">
                    <details className="group">
                      <summary
                        aria-label={t("packageRenameFor", { name: pkg.name })}
                        className={cx(
                          "inline-flex min-h-11 cursor-pointer list-none items-center rounded-sm text-body-sm font-semibold text-brand-primary-text hover:underline md:min-h-8 [&::-webkit-details-marker]:hidden",
                          focus,
                        )}
                      >
                        {t("packageRename")}
                      </summary>
                      <ActionForm
                        action={renamePackage}
                        typed
                        className="mt-2 flex flex-wrap items-end gap-2"
                      >
                        <input type="hidden" name="locale" value={locale} />
                        <input type="hidden" name="id" value={pkg.id} />
                        <label className="flex flex-col gap-1 text-caption font-medium text-fg-secondary">
                          {t("packageNameLabel")}
                          <input
                            name="name"
                            required
                            maxLength={80}
                            defaultValue={pkg.name}
                            className={cx(
                              "min-h-11 rounded-input border border-line-strong bg-surface-card px-3 text-body text-fg-primary md:min-h-10",
                              focus,
                            )}
                          />
                        </label>
                        <Button type="submit" variant="secondary">
                          {t("packageSave")}
                        </Button>
                      </ActionForm>
                    </details>
                    <PackageDeleteButton
                      id={pkg.id}
                      locale={locale}
                      label={t("packageDelete")}
                      ariaLabel={t("packageDeleteFor", { name: pkg.name })}
                      confirmPrompt={t("packageDeleteConfirm")}
                      yesLabel={t("packageDeleteYes")}
                      noLabel={t("packageDeleteNo")}
                    />
                  </div>
                </div>
                <div className="flex shrink-0 flex-col items-end gap-2 max-md:w-full max-md:items-stretch">
                  {/* An incomplete package has no total yet: no "৳0". */}
                  {current && current.total > 0 ? (
                    <Price amount={current.total} size="row" className="max-md:self-end" />
                  ) : null}
                  <div className="flex flex-wrap gap-2 max-md:[&>*]:flex-1">
                    <ButtonLink
                      href={href(editHref(pkg), locale)}
                      variant="secondary"
                      aria-label={t("packageEditFor", { name: pkg.name })}
                    >
                      {t("packageEdit")}
                    </ButtonLink>
                    {ready ? (
                      <>
                        <ActionForm action={quotePackage} className="flex">
                          <input type="hidden" name="locale" value={locale} />
                          <input type="hidden" name="id" value={pkg.id} />
                          <PendingSubmit
                            variant="secondary"
                            className="w-full"
                            aria-label={t("packageGetQuoteFor", { name: pkg.name })}
                          >
                            {t("packageGetQuote")}
                          </PendingSubmit>
                        </ActionForm>
                        <ActionForm action={sharePackage} className="flex">
                          <input type="hidden" name="locale" value={locale} />
                          <input type="hidden" name="id" value={pkg.id} />
                          <PendingSubmit
                            variant="secondary"
                            className="w-full"
                            aria-label={t("packageShareFor", { name: pkg.name })}
                          >
                            {t("packageShare")}
                          </PendingSubmit>
                        </ActionForm>
                        <ActionForm action={addSavedPackage} adds className="flex">
                          <input type="hidden" name="locale" value={locale} />
                          <input type="hidden" name="id" value={pkg.id} />
                          <PendingSubmit
                            className="w-full"
                            aria-label={t("packageAddFor", { name: pkg.name })}
                          >
                            {tProduct("addToCart")}
                          </PendingSubmit>
                        </ActionForm>
                      </>
                    ) : null}
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      ) : (
        <EmptyState
          className="rounded-card border border-line-default bg-surface-card"
          icon={<IconCpu size={24} />}
          title={t("noPackagesTitle")}
          description={t("noPackagesText")}
        />
      )}
    </AccountShell>
  );
}
