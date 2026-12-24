import { Breadcrumb, ButtonLink, EmptyState, formatPrice } from "@technova/ui";
import { IconEye } from "@technova/ui/icons";
import type { Metadata } from "next";
import type { Locale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { cookies } from "next/headers";
import { Suspense } from "react";
import { CartThumb } from "../../../components/cart/CartThumb.tsx";
import { SavedPackageCard } from "../../../components/cart/SavedPackageCard.tsx";
import { ClearHistoryButton } from "../../../components/recent/ClearHistoryButton.tsx";
import { href } from "../../../lib/catalog/categories.ts";
import { toCardProduct } from "../../../lib/catalog/products.ts";
import { getProductsByIds } from "../../../lib/data/products.ts";
import { parseRecentIds, RECENT_COOKIE } from "../../../lib/recently-viewed.ts";

// Reads the visitor's cookie, so it is never cached; see lib/static-params.ts (issue 1098).
export const dynamic = "force-dynamic";

// /recently-viewed (issue 1070): "Continue where you left off" as its own page, from the home row
// in Figma (desktop 198:117, mobile 198:10582). The products in `tn_recent` (newest first, up to
// 5, written only after cookie consent), then the latest saved builder package. Per visitor, so
// never indexed and not in the sitemap.

type Props = PageProps<"/[locale]/recently-viewed">;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale: locale as Locale, namespace: "recent" });
  return { title: t("title"), robots: { index: false, follow: false } };
}

export default async function RecentlyViewedPage({ params }: Props) {
  const locale = (await params).locale as Locale;
  setRequestLocale(locale);
  const ids = parseRecentIds((await cookies()).get(RECENT_COOKIE)?.value);
  const [t, tCommon, tCategory, tProduct, records] = await Promise.all([
    getTranslations({ locale, namespace: "recent" }),
    getTranslations({ locale, namespace: "common" }),
    getTranslations({ locale, namespace: "category" }),
    getTranslations({ locale, namespace: "product" }),
    ids.length
      ? // A failed lookup shows the empty state, never an error page.
        getProductsByIds(ids).catch((err) => {
          console.error("recently viewed lookup failed", err);
          return [];
        })
      : Promise.resolve([]),
  ]);
  const products = records.map(toCardProduct);

  return (
    <main
      id="main"
      className="mx-auto flex max-w-page flex-col gap-6 px-gutter py-5 pb-12 md:gap-8"
    >
      <div className="hidden md:block">
        <Breadcrumb
          label={tCategory("breadcrumb")}
          items={[{ label: tCommon("home"), href: href("/", locale) }, { label: t("title") }]}
        />
      </div>
      {products.length ? (
        <section aria-labelledby="recent-heading" className="flex flex-col gap-4">
          <div className="flex items-end justify-between gap-3">
            <div className="flex min-w-0 flex-col gap-1">
              <h1 id="recent-heading" className="text-h3 text-fg-primary md:text-h2">
                {t("title")}
              </h1>
              <p className="text-body text-fg-secondary">{t("subtitle")}</p>
            </div>
            <ClearHistoryButton text={t("clear")} label={t("clearLabel")} />
          </div>
          <ul
            data-testid="recent-list"
            className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 md:gap-4 lg:grid-cols-4"
          >
            {products.map((p) => (
              <li key={p.id} className="min-w-0">
                <a
                  href={href(p.path, locale)}
                  className="flex h-full items-center gap-2.5 rounded-card border border-line-default bg-surface-card p-2.25 hover:border-brand-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring max-md:rounded-card-phone md:gap-3 md:p-3"
                >
                  <CartThumb src={p.image ?? undefined} size={64} card className="max-md:size-11" />
                  <span className="flex min-w-0 flex-1 flex-col gap-1">
                    <span className="line-clamp-2 text-caption font-semibold text-fg-primary md:text-body">
                      {p.title}
                    </span>
                    <span className="text-body font-bold text-brand-accent-text tabular-nums">
                      {p.price === null ? tProduct("callForPrice") : formatPrice(p.price)}
                    </span>
                  </span>
                </a>
              </li>
            ))}
          </ul>
        </section>
      ) : (
        <EmptyState
          size="lg"
          className="md:rounded-card md:border md:border-line-default md:bg-surface-card"
          headingLevel={1}
          icon={<IconEye size={56} />}
          title={t("emptyTitle")}
          description={t("emptyText")}
          action={
            <ButtonLink href={href("/", locale)} size="lg" className="min-w-44 md:min-w-37.5">
              {t("startShopping")}
            </ButtonLink>
          }
        />
      )}
      {/* The latest saved builder package (issue 1072): streamed, nothing when signed out, with
          no package or with the builder off. */}
      <Suspense fallback={null}>
        <SavedPackageCard locale={locale} />
      </Suspense>
    </main>
  );
}
