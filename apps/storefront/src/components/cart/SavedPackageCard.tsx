import { ButtonLink, cx, Price } from "@technova/ui";
import { IconCpu } from "@technova/ui/icons";
import type { Locale } from "next-intl";
import { getTranslations } from "next-intl/server";
import { latestSavedPackage } from "../../lib/account.ts";
import { editHref, lineSummary } from "../../lib/builder/account-view.ts";
import { anyBuilderOn } from "../../lib/builder/server.ts";
import { href } from "../../lib/catalog/categories.ts";
import { routes } from "../../lib/routes.ts";

const focus =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";

/**
 * The customer's latest saved builder package, next to recently viewed on the empty cart (issue
 * 1072): its name, today's total and status, "Open in builder" and "All saved packages". Nothing
 * at all while the builder is off, when signed out, with no package, or when the read fails or
 * times out (3 s). The page renders it inside <Suspense fallback={null}>, so it never holds up
 * the page.
 */
export async function SavedPackageCard({ locale }: { locale: Locale }) {
  if (!(await anyBuilderOn())) return null;
  const pkg = await latestSavedPackage();
  if (!pkg) return null;
  const [t, tAccount] = await Promise.all([
    getTranslations({ locale, namespace: "cart" }),
    getTranslations({ locale, namespace: "account" }),
  ]);
  const { current } = pkg;
  const ok = current?.status === "ok";
  return (
    <section
      aria-labelledby="saved-package-heading"
      data-testid="saved-package-card"
      className="flex flex-col gap-3"
    >
      <h2 id="saved-package-heading" className="text-h3 font-semibold text-fg-primary">
        {t("savedPackageTitle")}
      </h2>
      <div className="flex flex-wrap items-center gap-4 rounded-card border border-line-default bg-surface-card p-5 max-md:rounded-card-phone max-md:p-4">
        <span
          aria-hidden
          className="flex size-14 shrink-0 items-center justify-center rounded-lg bg-surface-page text-brand-primary"
        >
          <IconCpu size={24} />
        </span>
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="text-body-lg font-semibold text-fg-primary">{pkg.name}</span>
            <span
              data-testid="saved-package-status"
              className={cx(
                "inline-flex rounded-badge px-2 py-0.75 text-caption font-semibold",
                ok ? "bg-status-success text-status-on-success" : "bg-line-strong text-fg-primary",
              )}
            >
              {ok ? tAccount("packageCompatible") : tAccount("packageDraft")}
            </span>
          </p>
          <p className="line-clamp-1 text-body-sm text-fg-secondary">
            {lineSummary((current ?? pkg.saved).lines)}
          </p>
        </div>
        <div className="flex shrink-0 flex-col items-end gap-2 max-md:w-full max-md:items-stretch">
          {current && current.total > 0 ? (
            <Price amount={current.total} size="md" className="max-md:self-end" />
          ) : null}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 max-md:justify-between">
            <a
              href={href(routes.accountPackages, locale)}
              className={cx(
                "inline-flex min-h-11 items-center rounded-xs text-body font-semibold text-brand-primary-text hover:underline md:min-h-10",
                focus,
              )}
            >
              {t("savedPackageAll")}
            </a>
            <ButtonLink href={href(editHref(pkg), locale)} variant="secondary">
              {t("savedPackageOpen")}
            </ButtonLink>
          </div>
        </div>
      </div>
    </section>
  );
}
