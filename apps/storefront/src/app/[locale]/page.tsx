import { CategoryTile, SectionTitle } from "@technova/ui";
import type { Metadata } from "next";
import type { Locale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { connection } from "next/server";
import { CategoryIcon } from "../../components/CategoryIcon.tsx";
import { Hero, type HeroBanner } from "../../components/home/Hero.tsx";
import { ProductGrid } from "../../components/ProductGrid.tsx";
import { pageAlternates } from "../../i18n/alternates.ts";
import { routing } from "../../i18n/routing.ts";
import { buildCategoryTree, href, type CategoryNode } from "../../lib/catalog/categories.ts";
import { featured, toCardProduct } from "../../lib/catalog/products.ts";
import { listCategories } from "../../lib/data/categories.ts";
import { listProducts } from "../../lib/data/products.ts";
import { MedusaUnavailableError } from "../../lib/data/store.ts";
import { site, siteUrl } from "../../lib/site.ts";

// Home (T-01 198:4, M01 27:14731 / TM-01): hero, category tiles, featured products. Further
// sections (trust strip, banners, brands, showroom, FAQ) follow with Payload content.

const FEATURED = 10;
// Candidates for Featured: enough to fill the row after dropping noindex products.
const CANDIDATES = 60;

export async function generateMetadata({ params }: PageProps<"/[locale]">): Promise<Metadata> {
  const { locale } = await params;
  return { alternates: pageAlternates("/", locale as Locale, siteUrl(), routing.locales) };
}

async function load() {
  try {
    const [categories, products] = await Promise.all([
      listCategories(),
      listProducts({ limit: CANDIDATES }),
    ]);
    return { categories, products: products.products };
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

export default async function HomePage({ params }: PageProps<"/[locale]">) {
  const locale = (await params).locale as Locale;
  setRequestLocale(locale);
  const [t, tProduct, data] = await Promise.all([
    getTranslations({ locale, namespace: "home" }),
    getTranslations({ locale, namespace: "product" }),
    load(),
  ]);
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
