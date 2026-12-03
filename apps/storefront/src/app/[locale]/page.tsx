import type { HttpTypes } from "@medusajs/types";
import { Price } from "@technova/ui";
import type { Metadata } from "next";
import type { Locale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { connection } from "next/server";
import { pageAlternates } from "../../i18n/alternates.ts";
import { Link } from "../../i18n/navigation.ts";
import { routing } from "../../i18n/routing.ts";
import { listProducts } from "../../lib/data/products.ts";
import { MedusaUnavailableError } from "../../lib/data/store.ts";
import { site, siteUrl } from "../../lib/site.ts";

// Placeholder home (Day 1): proves the Medusa wiring. The real home comes from Figma 283:1159.

export async function generateMetadata({ params }: PageProps<"/[locale]">): Promise<Metadata> {
  const { locale } = await params;
  return { alternates: pageAlternates("/", locale as Locale, siteUrl(), routing.locales) };
}

function lowestPrice(product: HttpTypes.StoreProduct): number | undefined {
  const amounts = (product.variants ?? [])
    .map((v) => v.calculated_price?.calculated_amount)
    .filter((a): a is number => typeof a === "number");
  return amounts.length ? Math.min(...amounts) : undefined;
}

async function loadProducts() {
  try {
    return await listProducts({ limit: 12 });
  } catch (err) {
    if (!(err instanceof MedusaUnavailableError)) throw err;
    // Backend down or not configured: render per request instead of caching this state
    // (at build time this makes the route dynamic; during a revalidation the old page stays).
    await connection();
    console.error(err);
    return null;
  }
}

export default async function HomePage({ params }: PageProps<"/[locale]">) {
  const locale = (await params).locale as Locale;
  setRequestLocale(locale);
  const t = await getTranslations({ locale, namespace: "home" });
  const tCommon = await getTranslations({ locale, namespace: "common" });
  const result = await loadProducts();

  return (
    <main id="main" className="mx-auto max-w-page px-gutter py-8">
      <div className="flex items-center justify-between gap-4">
        <h1 className="text-h1">{t("title", { store: site.name })}</h1>
        <nav aria-label={tCommon("language")}>
          <ul className="flex gap-3 text-body">
            {routing.locales.map((l) => (
              <li key={l}>
                <Link
                  href="/"
                  locale={l}
                  lang={l}
                  hrefLang={l}
                  aria-current={l === locale ? "true" : undefined}
                  className="text-brand-primary-text underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-focus-ring aria-[current]:font-semibold"
                >
                  {l === "en" ? "English" : "বাংলা"}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      </div>

      <section aria-labelledby="products" className="mt-8">
        <h2 id="products" className="text-h2">
          {t("products")}
        </h2>
        {result === null ? (
          <p role="status" className="mt-4 text-fg-secondary">
            {t("unavailable")}
          </p>
        ) : result.products.length === 0 ? (
          <p className="mt-4 text-fg-secondary">{t("empty")}</p>
        ) : (
          <ul className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4" data-testid="product-list">
            {result.products.map((p) => {
              const price = lowestPrice(p);
              return (
                <li
                  key={p.id}
                  className="rounded-card border border-line-default bg-surface-card p-4"
                >
                  {/* Product text stays English on /bn at launch (HANDOFF §2). */}
                  <p lang="en" className="text-body font-semibold">
                    {p.title}
                  </p>
                  <p className="mt-2">
                    {price === undefined ? (
                      <span className="text-body text-fg-secondary">{t("priceOnRequest")}</span>
                    ) : (
                      <Price amount={price} />
                    )}
                  </p>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </main>
  );
}
