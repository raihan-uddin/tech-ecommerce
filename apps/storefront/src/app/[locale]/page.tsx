import { CategoryTile, SectionTitle } from "@technova/ui";
import type { Metadata } from "next";
import type { Locale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { connection } from "next/server";
import { CategoryIcon } from "../../components/CategoryIcon.tsx";
import { Hero, type HeroBanner } from "../../components/home/Hero.tsx";
import { ProductGrid } from "../../components/ProductGrid.tsx";
import { localeUrl, pageAlternates } from "../../i18n/alternates.ts";
import { routing } from "../../i18n/routing.ts";
import { buildCategoryTree, href, type CategoryNode } from "../../lib/catalog/categories.ts";
import { featured, toCardProduct, type ProductRecord } from "../../lib/catalog/products.ts";
import { listCategories } from "../../lib/data/categories.ts";
import { listProducts } from "../../lib/data/products.ts";
import { getBusinessSettings, pickL10n } from "../../lib/data/settings.ts";
import { MedusaUnavailableError } from "../../lib/data/store.ts";
import { site, siteUrl } from "../../lib/site.ts";
import { organizationJsonLd, websiteJsonLd } from "../../lib/structured-data.ts";

// Home (T-01 198:4, M01 27:14731 / TM-01): hero, category tiles, featured products. Further
// sections (trust strip, banners, brands, showroom, FAQ) follow with Payload content.

const FEATURED = 12;
// Newest products, a page at a time, until FEATURED indexable cards are available. Products
// flagged `featured` in admin are picked first from what is loaded (the Store API cannot filter
// on metadata; a backend filter can replace this scan later).
const PAGE = 100;
const MAX_SCAN = 500;

async function featuredCandidates() {
  const all: ProductRecord[] = [];
  for (let offset = 0; offset < MAX_SCAN; offset += PAGE) {
    const { products, count } = await listProducts({ limit: PAGE, offset, order: "-created_at" });
    all.push(...products);
    const indexable = all.filter((p) => p.metadata?.seo_noindex !== true).length;
    if (indexable >= FEATURED || offset + PAGE >= count) break;
  }
  return all;
}

export async function generateMetadata({ params }: PageProps<"/[locale]">): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale: locale as Locale, namespace: "meta" });
  return {
    // The brand name alone says nothing in a search result: name + what the shop sells.
    title: { absolute: t("homeTitle", { store: site.name }) },
    alternates: pageAlternates("/", locale as Locale, siteUrl(), routing.locales),
  };
}

async function load() {
  try {
    const [categories, products] = await Promise.all([listCategories(), featuredCandidates()]);
    return { categories, products };
  } catch (err) {
    if (!(err instanceof MedusaUnavailableError)) throw err;
    // Backend down or not configured: render per request instead of caching this state
    // (at build time this makes the route dynamic; during a revalidation the old page stays).
    await connection();
    console.error(err);
    return null;
  }
}

/** Tiles: categories flagged `featured` in admin (leaf or top level), else the top level. */
function tiles(tree: CategoryNode[]): CategoryNode[] {
  const all = tree.flatMap((c) => [c, ...c.children]);
  const flagged = all.filter((c) => c.featured);
  return (flagged.length ? flagged : tree).slice(0, 12);
}

function jsonLd(data: unknown) {
  return (
    <script
      type="application/ld+json"
      // JSON.stringify output with "<" escaped cannot close the script element.
      dangerouslySetInnerHTML={{ __html: JSON.stringify(data).replace(/</g, "\\u003c") }}
    />
  );
}

export default async function HomePage({ params }: PageProps<"/[locale]">) {
  const locale = (await params).locale as Locale;
  setRequestLocale(locale);
  const [t, tProduct, data, settings] = await Promise.all([
    getTranslations({ locale, namespace: "home" }),
    getTranslations({ locale, namespace: "product" }),
    load(),
    getBusinessSettings(),
  ]);
  const origin = siteUrl();
  // One Organization name everywhere (the English trading name); the WebSite name follows the page.
  const orgName = pickL10n(settings?.trading_name, "en") || site.name;
  const name = pickL10n(settings?.trading_name, locale) || site.name;
  const tree = data ? buildCategoryTree(data.categories, locale) : [];
  const top = tree[0];
  const banners: HeroBanner[] = tree.slice(1, 3).map((c) => ({
    eyebrow: t("bannerEyebrow"),
    title: c.name,
    cta: { label: t("bannerCta"), href: href(c.path, locale) },
  }));
  const products = data ? featured(data.products.map(toCardProduct), FEATURED) : [];

  return (
    <main id="main" className="mx-auto flex max-w-page flex-col gap-section px-gutter py-6">
      {jsonLd(
        organizationJsonLd({
          name: orgName,
          origin,
          logo: `${origin}/brand/${site.logos.options[site.logo].light.src}`,
          settings,
        }),
      )}
      {jsonLd(
        websiteJsonLd({
          name,
          home: localeUrl("/", locale, origin),
        }),
      )}
      <Hero
        slide={{
          eyebrow: t("heroEyebrow"),
          title: t("heroTitle", { store: site.name }),
          subtitle: t("heroSubtitle"),
          cta: top
            ? { label: t("heroCta", { category: top.name }), href: href(top.path, locale) }
            : { label: t("viewAll"), href: href("/", locale) },
        }}
        banners={banners}
      />

      {tree.length ? (
        <section aria-labelledby="home-categories" className="flex flex-col gap-5">
          <SectionTitle id="home-categories" title={t("categories")} />
          <ul className="grid grid-cols-3 gap-2.5 md:grid-cols-4 lg:grid-cols-6">
            {tiles(tree).map((c) => (
              <li key={c.id}>
                <CategoryTile
                  href={href(c.path, locale)}
                  name={c.name}
                  icon={<CategoryIcon name={c.icon} />}
                  className="h-full"
                />
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section aria-labelledby="home-featured" className="flex flex-col gap-5">
        <SectionTitle
          id="home-featured"
          title={t("featured")}
          {...(top ? { link: { href: href(top.path, locale), label: t("viewAll") } } : {})}
        />
        {data === null ? (
          <p role="status" className="text-fg-secondary">
            {t("unavailable")}
          </p>
        ) : products.length === 0 ? (
          <p className="text-fg-secondary">{t("empty")}</p>
        ) : (
          <ProductGrid products={products} locale={locale} t={tProduct} />
        )}
      </section>
    </main>
  );
}
