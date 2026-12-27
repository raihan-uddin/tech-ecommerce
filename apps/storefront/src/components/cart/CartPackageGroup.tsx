import { ButtonLink, formatPrice } from "@technova/ui";
import { IconCheck, IconInfo, IconPackage, IconWrench } from "@technova/ui/icons";
import type { Locale } from "next-intl";
import { getTranslations } from "next-intl/server";
import type { PackageGroup } from "../../lib/builder/cart-package.ts";
import { decodeSecurity } from "../../lib/builder/security-state.ts";
import { byMetre } from "../../lib/builder/state.ts";
import type { LineStockIssue } from "../../lib/cart-view.ts";
import { localePath } from "../../i18n/alternates.ts";
import { builderPaths } from "../../lib/builder/page.ts";
import { href } from "../../lib/catalog/categories.ts";
import { RemovePackageButton } from "./CartLineControls.tsx";
import { CartThumb } from "./CartThumb.tsx";

/**
 * A builder package in the cart (P-09 243:13734, issues 594 and 203): one card with the
 * package's parts, the stock re-check and the package total (the parts' live prices only). The
 * installation is never a line here (owner, 16 Dec, #1328): `group.install` says how it is
 * priced, and for `phone` the group says "price confirmed over the phone", with no amount. For
 * `band` the page passes the engine's amount (`installation`, issue 592): shown under the parts
 * total as paid at installation and not part of this order, with the "package with installation"
 * figure the builder and the PDF show. The parts
 * have no quantity or remove controls: the package is changed in the builder ("Edit in
 * builder") or removed as a whole. A part that can no longer be ordered says so, and the fix is
 * the builder, which swaps it and shows why (checkout waits, as for any cart line).
 */
export async function CartPackageGroup({
  group,
  issues,
  locale,
  installation,
}: {
  group: PackageGroup;
  issues: ReadonlyMap<string, LineStockIssue>;
  locale: Locale;
  /** The engine's band amount for this package, taka (`packageInstallations`); information only. */
  installation?: number;
}) {
  const t = await getTranslations({ locale, namespace: "cart" });
  const tBuilder = await getTranslations({ locale, namespace: "builder" });
  const label = locale === "bn" ? group.label.bn || group.label.en : group.label.en;
  const broken = group.lines.some((l) => issues.get(l.id));
  const builder = decodeSecurity(group.edit) ? builderPaths.security : builderPaths.cctv;
  const edit = `${localePath(builder, locale)}${group.edit ? `?p=${group.edit}` : ""}`;
  return (
    <section
      aria-label={label}
      data-testid="cart-package"
      className="overflow-hidden rounded-card border-2 border-brand-primary bg-surface-card"
    >
      <header className="flex flex-wrap items-center gap-3 bg-brand-primary-soft px-4 py-3 md:px-5">
        <IconPackage size={20} className="shrink-0 text-brand-primary-text" />
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <h2 className="text-body-lg font-semibold text-fg-primary">{label}</h2>
          <p className="text-caption text-fg-secondary">{t("packageBuilt")}</p>
        </div>
        <div className="flex basis-full items-center justify-between gap-4 md:basis-auto md:justify-end">
          <ButtonLink href={edit} variant="secondary" size="md">
            {t("packageEdit")}
          </ButtonLink>
          <RemovePackageButton
            packageId={group.id}
            label={t("packageRemove")}
            accessibleLabel={t("packageRemoveLabel", { label })}
            error={t("error")}
          />
        </div>
      </header>
      <ul className="divide-y divide-line-default">
        {group.lines.map((l) => {
          const issue = issues.get(l.id);
          return (
            <li
              key={l.id}
              data-testid="cart-package-line"
              className="flex items-center gap-3 px-4 py-3 md:px-5"
            >
              <CartThumb src={l.thumbnail} size={52} />
              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                {l.handle ? (
                  <a
                    href={href(`/${l.handle}`, locale)}
                    className="text-body text-fg-primary hover:text-brand-primary-text focus-visible:outline-2 focus-visible:outline-focus-ring"
                  >
                    <span className="line-clamp-2">{l.title}</span>
                  </a>
                ) : (
                  <span className="line-clamp-2 text-body text-fg-primary">{l.title}</span>
                )}
                {issue ? (
                  <span
                    data-testid="line-stock"
                    className="text-caption font-semibold text-status-danger-text"
                  >
                    {issue.kind === "out"
                      ? t("packagePartOut")
                      : issue.left === undefined || issue.shared
                        ? t("packagePartFewer")
                        : t("packagePartShort", { count: issue.left })}
                  </span>
                ) : null}
              </div>
              <span className="shrink-0 text-caption text-fg-secondary tabular-nums">
                {l.perMetre || (l.pkg && byMetre(l.pkg.role))
                  ? t("packageMetres", { n: String(l.quantity) })
                  : t("packageQty", { n: String(l.quantity) })}
              </span>
              <span className="w-24 shrink-0 text-right text-body font-semibold text-fg-primary tabular-nums">
                {formatPrice(l.total)}
              </span>
            </li>
          );
        })}
        {group.install === "phone" ? (
          // Installation priced over the phone (#1328): said, never an amount or in the total.
          <li
            data-testid="cart-package-installation"
            className="flex items-center gap-3 px-4 py-3 md:px-5"
          >
            <span className="inline-flex size-13 shrink-0 items-center justify-center rounded-md bg-brand-primary-soft text-brand-primary-text">
              <IconWrench size={20} />
            </span>
            <span className="text-body text-fg-primary">{tBuilder("installationPhone")}</span>
          </li>
        ) : null}
      </ul>
      <footer className="flex flex-col gap-2 border-t border-line-default bg-surface-page px-4 py-3 md:flex-row md:items-center md:justify-between md:px-5">
        {broken ? (
          <p role="alert" className="flex items-start gap-2 text-caption text-status-danger-text">
            <IconInfo size={16} className="mt-0.5 shrink-0" />
            {t("packageStockIssue")}
          </p>
        ) : (
          <p className="flex items-center gap-2 text-caption text-fg-secondary">
            <IconCheck size={16} className="shrink-0 text-status-success-text" />
            {t("packageStockOk", { n: String(group.count) })}
          </p>
        )}
        <p className="text-body-lg font-semibold text-fg-primary tabular-nums">
          {t("packageTotal")} {formatPrice(group.total)}
        </p>
      </footer>
      {(group.install === "band" || group.install === "per_door") && installation ? (
        // Priced by bands (issue 592): said with its amount, never in the total or on the order.
        <div
          data-testid="cart-package-installation"
          className="flex flex-col gap-1 border-t border-line-default bg-surface-page px-4 py-3 md:px-5"
        >
          <p className="flex items-center justify-between gap-4 text-body text-fg-primary">
            <span className="flex items-center gap-2">
              <IconWrench size={16} className="shrink-0 text-brand-primary-text" />
              {t("packageInstallation")}
            </span>
            <span className="shrink-0 tabular-nums">{formatPrice(installation)}</span>
          </p>
          <p className="text-caption text-fg-secondary">{t("packageInstallationNote")}</p>
          <p
            data-testid="cart-package-with-installation"
            className="flex items-center justify-between gap-4 text-body font-semibold text-fg-primary"
          >
            <span>{t("packageWithInstallation")}</span>
            <span className="shrink-0 tabular-nums">{formatPrice(group.total + installation)}</span>
          </p>
        </div>
      ) : null}
    </section>
  );
}
