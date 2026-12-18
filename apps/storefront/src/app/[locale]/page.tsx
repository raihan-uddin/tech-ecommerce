import { ButtonLink, formatNumber, logoSetFrom, SectionTitle, Tabs } from "@technova/ui";
import type { Metadata } from "next";
import type { GaList } from "../../lib/analytics.ts";
import type { Locale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { connection } from "next/server";
import type { ReactNode } from "react";
import { CategoryIcon } from "../../components/CategoryIcon.tsx";
import { serviceHighlights, TRUST_KINDS } from "../../components/highlights.ts";
import { AboutFaqSection } from "../../components/home/AboutFaqSection.tsx";
import { HomeGuides } from "../../components/home/HomeGuides.tsx";
import { CategoryStrip } from "../../components/home/CategoryStrip.tsx";
import { FlashDeals } from "../../components/home/FlashDeals.tsx";
import {
  localisedImages,
  type HeroBanner,
  type HeroSlide,
} from "../../components/home/HeroParts.tsx";
import { PromoBanners, type PromoBanner } from "../../components/home/PromoBanners.tsx";
import { ShopByNeed, ShopByPlace } from "../../components/home/ShopByGuided.tsx";
import { ShowroomSection } from "../../components/home/ShowroomSection.tsx";
import { TopBrands } from "../../components/home/TopBrands.tsx";
import { TrustStrip } from "../../components/home/TrustStrip.tsx";
import { WhatsAppFloat } from "../../components/home/WhatsAppFloat.tsx";
import { ProductGrid } from "../../components/ProductGrid.tsx";
import { localeUrl, pageAlternates } from "../../i18n/alternates.ts";
import { routing } from "../../i18n/routing.ts";
import {
  buildCategoryTree,
  categoryProductCounts,
  descendantIds,
  href,
  stripTiles,
  tabCategories,
  type CategoryRecord,
} from "../../lib/catalog/categories.ts";
import {
  categoryRow,
  featured,
  featuredPool,
  featuredSubtitle,
  toCardProduct,
  type CardProduct,
  type ProductRecord,
} from "../../lib/catalog/products.ts";
import {
  bannerLinkAllowed,
  heroPick,
  slideLinkExists,
  type HeroPick,
} from "../../lib/catalog/hero.ts";
import { toCampaigns } from "../../lib/catalog/campaigns.ts";
import {
  contentPaths,
  contentValues,
  getContentDoc,
  hasContentPage,
  renderFaq,
  type ContentSlug,
} from "../../lib/content.ts";
import { listCategories } from "../../lib/data/categories.ts";
import { listBrands } from "../../lib/data/facets.ts";
import { getFlashDeal } from "../../lib/data/flash-deal.ts";
import {
  listFeaturedProducts,
  listProducts,
  listProductsForSitemap,
} from "../../lib/data/products.ts";
import {
  addressLine,
  getBusinessSettings,
  getStorefrontSettings,
  ownL10n,
  pickL10n,
  type Weekday,
} from "../../lib/data/settings.ts";
import {
  extractAboutSummary,
  HOME_FAQ_LIMIT,
  homeLayoutPlan,
  shopByNeedTiles,
  topBrandsForHome,
} from "../../lib/home-sections.ts";
import { brandPath, routes } from "../../lib/routes.ts";
import { lowestPrices } from "../../lib/search.ts";
import { socialMetadata } from "../../lib/seo-metadata.ts";
import { site, siteUrl } from "../../lib/site.ts";
import { seoTemplates } from "../../lib/seo-templates.ts";
import { builderPaths } from "../../lib/builder/page.ts";
import { placeTileTarget, surveyOffered } from "../../lib/builder/packages.ts";
import { readyPackagesPriced, sharedQuickPackage } from "../../lib/builder/server.ts";
import { currentTheme } from "../../lib/theme-preview.ts";
import { effectiveHomeBanners } from "@technova/clients/home-banners";
import { organizationJsonLd, websiteJsonLd } from "../../lib/structured-data.ts";

// Home (T-01 198:4, M01 27:14731 / TM-01): hero, category tiles, trust strip, tabbed product
// rows, promo banners. Further sections (brands, showroom, FAQ) follow with Payload content.

interface HomeTab {
  id: string;
  label: string;
  products: CardProduct[];
  /** "View all" under a category tab. */
  more?: { href: string; label: string };
}

// Two rows of five on desktop (198:230).
const FEATURED = 10;
// The products flagged `featured` in admin, whatever their age (issue 1118), then the newest
// products, a page at a time, until FEATURED indexable cards are available.
const PAGE = 100;
const MAX_SCAN = 500;
// Product tabs (198:217): "All" (the featured products), then the first five categories of the
// category strip that have products. Cards per category tab (two desktop rows), and how many of a category's newest
// products are read to find that many indexable ones.
const ROW = 10;
const CATEGORY_TABS = 5;
const ROW_POOL = 30;

async function featuredCandidates() {
  const [flagged, newest] = await Promise.all([listFeaturedProducts(FEATURED), newestCandidates()]);
  return featuredPool<ProductRecord>(flagged, newest);
}

async function newestCandidates() {
  const all: ProductRecord[] = [];
  for (let offset = 0; offset < MAX_SCAN; offset += PAGE) {
    const { products, count } = await listProducts({ limit: PAGE, offset, order: "-created_at" });
    all.push(...products);
    const indexable = all.filter((p) => p.metadata?.seo_noindex !== true).length;
    if (indexable >= FEATURED || offset + PAGE >= count) break;
  }
  return all;
}

/** Hero C's compact Quick quote (package builder on): texts from the builder messages. */
async function heroQuoteWidget(locale: Locale) {
  const [{ HeroQuoteWidget }, t, start] = await Promise.all([
    import("../../components/builder/HeroQuoteWidget.tsx"),
    getTranslations({ locale, namespace: "builder" }),
    // The starting kit (home, four cameras) from the shared 60 s read: no viewer's IP, one build a
    // minute at most however many visit.
    sharedQuickPackage("home", { indoor: 2, outdoor: 2 }).catch(() => null),
  ]);
  return (
    <HeroQuoteWidget
      builderHref={href(builderPaths.cctv, locale)}
      initialTotal={start && start.status !== "incomplete" ? start.totals.total : null}
      labels={{
        eyebrow: t("heroEyebrow"),
        title: t("heroTitle"),
        where: t("q1"),
        places: {
          home: t("heroPlace_home"),
          shop: t("heroPlace_shop"),
          office: t("heroPlace_office"),
          factory: t("heroPlace_factory"),
        },
        how: t("heroHow"),
        decrease: t("heroFewer"),
        increase: t("heroMore"),
        kitOne: t.raw("heroKitOne") as string,
        kitMany: t.raw("heroKitMany") as string,
        from: t("heroFrom"),
        unavailable: t("unavailable"),
        cta: t("heroCta"),
      }}
    />
  );
}

export async function generateMetadata({ params }: PageProps<"/[locale]">): Promise<Metadata> {
  const { locale } = await params;
  const loc = locale as Locale;
  const t = await getTranslations({ locale: loc, namespace: "meta" });
  // The shop's template (issue 514) ?? the built-in text.
  const template = await seoTemplates("home", loc);
  const title = template("title", { store: site.name }) ?? t("homeTitle", { store: site.name });
  const description =
    template("description", { store: site.name }) ?? t("description", { store: site.name });
  const origin = siteUrl();
  return {
    // The brand name alone says nothing in a search result: name + what the shop sells.
    title: { absolute: title },
    description,
    alternates: pageAlternates("/", loc, origin, routing.locales),
    ...socialMetadata({
      title,
      description,
      url: localeUrl("/", loc, origin),
      // No image: the helper uses the site's default /{locale}/opengraph-image, as every page.
      locale: loc,
      siteName: site.name,
    }),
  };
}

/** Newest products of the first categories of the strip, for the category tabs (issue 143, 881). */
async function categoryRows(categories: CategoryRecord[], counts: ReadonlyMap<string, number>) {
  // Only CATEGORY_TABS tiles become tabs, so tiles are fetched that many at a time, in strip
  // order, until that many rows have a card to show (issue 974). A tile whose products are all
  // noindex (no photo yet) is skipped as before and the next tile fills its place.
  const tops = tabCategories(buildCategoryTree(categories, routing.defaultLocale), counts);
  const rows: { id: string; products: Awaited<ReturnType<typeof listProducts>>["products"] }[] = [];
  let shown = 0;
  for (let i = 0; i < tops.length && shown < CATEGORY_TABS;) {
    const take = CATEGORY_TABS - shown;
    const batch = await Promise.all(
      tops.slice(i, i + take).map(async (top) => ({
        id: top.id,
        products: (
          await listProducts({
            categoryIds: descendantIds(categories, top.id),
            limit: ROW_POOL,
            order: "-created_at",
          })
        ).products,
      })),
    );
    i += take;
    rows.push(...batch);
    // The same test the tabs use below: the row has at least one card.
    shown += batch.filter((row) => categoryRow(row.products.map(toCardProduct), 1).length).length;
  }
  return rows;
}

// Hero slides and side banners (issue 879): how many of a category's products are read for its
// lowest price and photo. Enough for every category of the current catalogue. Category strip
// tiles (issue 880) need a photo only: one page of the newest products.
const HERO_SCAN = 300;
const TILE_SCAN = 24;

/**
 * The lowest price and a product photo of each hero category (client.json `home`) and of each
 * category strip tile and promo banner, by handle.
 */
async function categoryPicks(
  categories: CategoryRecord[],
  counts: ReadonlyMap<string, number>,
  home: HomeBanners,
): Promise<Map<string, HeroPick>> {
  const hero = new Set([...home.heroSlides, ...home.heroBanners].map((h) => h.category));
  // Category strip tiles (issue 880) and promo banners (issue 882) show a product photo.
  const strip = new Set([
    ...stripTiles(buildCategoryTree(categories, routing.defaultLocale)).map((c) => c.handle),
    ...tabCategories(buildCategoryTree(categories, routing.defaultLocale), counts).map(
      (c) => c.handle,
    ),
    ...home.promoBanners.map((b) => b.category),
    ...home.shopByNeed.map((n) => n.category),
  ]);
  const picks = await Promise.all(
    categories
      .filter((c) => hero.has(c.handle) || strip.has(c.handle))
      .map(async (c): Promise<[string, HeroPick]> => {
        const ids = descendantIds(categories, c.id);
        const scan = hero.has(c.handle) ? HERO_SCAN : TILE_SCAN;
        const all: ProductRecord[] = [];
        let complete = false;
        for (let offset = 0; offset < scan; offset += PAGE) {
          const limit = Math.min(PAGE, scan - offset);
          const { products, count } = await listProducts({ categoryIds: ids, limit, offset });
          all.push(...products);
          if (offset + limit >= count) {
            complete = true;
            break;
          }
        }
        return [c.handle, heroPick(all.map(toCardProduct), complete)];
      }),
  );
  // The exact lowest price from the index when it is configured; the scan's price otherwise.
  // Strip tiles need a photo only.
  const exact = await lowestPrices(picks.map(([h]) => h).filter((h) => hero.has(h)));
  return new Map(
    picks.map(([h, pick]): [string, HeroPick] => [
      h,
      exact?.has(h) ? { ...pick, from: exact.get(h) ?? null } : pick,
    ]),
  );
}

async function loadBrandsSafe() {
  try {
    return await listBrands();
  } catch (err) {
    console.error("home brands load failed", err);
    return [];
  }
}

async function loadContentPlaceholders(locale: Locale) {
  try {
    return (await contentValues(locale)).values;
  } catch (err) {
    console.error("home content placeholders load failed", err);
    return {};
  }
}

/**
 * The banners on the home page now: those saved in admin → Home banners (issue 1081) where the
 * setting holds that list and they are switched on and in their dates, else client.json `home`.
 * Also the Shop by need tiles (admin → Shop by need, issue 1271, else client.json).
 */
function homeBanners(setting: unknown, needSetting: unknown) {
  const home = effectiveHomeBanners(
    setting,
    {
      heroSlides: site.heroSlides,
      heroBanners: site.heroBanners,
      promoBanners: site.promoBanners,
    },
    Date.now(),
  );
  if (!home.valid) console.error("home_banners setting is invalid: client.json banners used");
  return { ...home, shopByNeed: shopByNeedTiles(needSetting, site.shopByNeed) };
}
type HomeBanners = ReturnType<typeof homeBanners>;

async function load(home: HomeBanners) {
  try {
    // Every product's categories (the sitemaps' cached read): which sub-categories fill the tabs
    // and which brands have published products for Top Brands.
    const [categories, products, all, brands] = await Promise.all([
      listCategories(),
      featuredCandidates(),
      listProductsForSitemap(),
      loadBrandsSafe(),
    ]);
    const counts = categoryProductCounts(
      categories,
      all.map((p) => (p.categories ?? []).map((c) => c.id)),
    );
    const [rows, hero] = await Promise.all([
      categoryRows(categories, counts),
      categoryPicks(categories, counts, home),
    ]);
    return { categories, products, rows, hero, topBrands: topBrandsForHome(brands, all) };
  } catch (err) {
    return uncached(err);
  }
}

// Any failed read (backend down or not configured, a bad response, a mapping bug): the page still
// renders, per request, so the degraded state is never cached (at build time this makes the route
// dynamic; during a revalidation the old page stays).
async function uncached(err: unknown) {
  await connection();
  console.error(err);
  return null;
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
  // The banners decide which categories' photos and prices to load, so `load` follows them.
  const storefrontRead = getStorefrontSettings().catch(uncached);
  const home = storefrontRead.then((s) => homeBanners(s?.home_banners, s?.shop_by_need));
  const [t, tProduct, tFooter, tDays, data, settings, storefront, homeLists, placeholders, deal] =
    await Promise.all([
      getTranslations({ locale, namespace: "home" }),
      getTranslations({ locale, namespace: "product" }),
      getTranslations({ locale, namespace: "footer" }),
      getTranslations({ locale, namespace: "days" }),
      home.then(load),
      getBusinessSettings().catch(uncached),
      storefrontRead,
      home,
      loadContentPlaceholders(locale),
      // The live flash deal (issue 1073); none, or a failed read: no section.
      getFlashDeal().catch(uncached),
    ]);
  const origin = siteUrl();
  // One Organization name everywhere (the English trading name); the WebSite name follows the page.
  const orgName = pickL10n(settings?.trading_name, "en") || site.name;
  const name = pickL10n(settings?.trading_name, locale) || site.name;
  const tree = data ? buildCategoryTree(data.categories, locale) : [];
  const top = tree[0];
  const nodes = tree.flatMap((c) => [c, ...c.children]);
  const node = (handle: string) => nodes.find((c) => c.handle === handle);
  const l10n = (v: { en: string; bn?: string | undefined }) => pickL10n(v, locale) ?? v.en;
  const opt = (v?: { en: string; bn?: string | undefined }) => (v ? l10n(v) : undefined);
  /** A banner's button target: its own `link` (admin, issue 1081) when that page exists, else its category. */
  const categoryPaths = new Set(nodes.map((c) => c.path));
  const categoryHandles = new Set(nodes.map((c) => c.handle));
  // Published campaign pages (issue 244) are link targets too.
  const campaignSlugs = new Set(toCampaigns(storefront?.campaign_pages).map((c) => c.slug));
  const ctaHref = (b: object, categoryPath: string) => {
    const link = "link" in b && typeof b.link === "string" ? b.link : undefined;
    const ok =
      link &&
      bannerLinkAllowed(
        link,
        categoryPaths,
        categoryHandles,
        contentPaths,
        (slug) => hasContentPage(slug as ContentSlug, locale),
        campaignSlugs,
      );
    return href(ok ? link : categoryPath, locale);
  };
  // Slides and side banners from admin or client.json `home` (a category this catalogue lacks is
  // left out); without them, one slide for the whole shop and the next two top-level categories.
  const presetSlides = homeLists.heroSlides.flatMap((s): HeroSlide[] => {
    const c = node(s.category);
    if (!c) return [];
    const pick = data?.hero.get(s.category);
    return [
      {
        tab: l10n(s.tab),
        eyebrow: opt(s.eyebrow),
        title: l10n(s.title),
        subtitle: opt(s.subtitle),
        from: pick?.from,
        priceNote: opt(s.priceNote),
        photo: pick?.photo,
        // The shop's banner photo (client.json, issue 848), shown instead of the product photo.
        // Artwork (issue: banners with the words drawn in): the Bangla files on /bn when the
        // shop has them, each falling back to its English one.
        ...localisedImages(s, locale),
        artwork: s.artwork,
        cta: { label: l10n(s.cta), href: ctaHref(s, c.path) },
        // Only to a page this client has (an info page without text has no route).
        secondary:
          s.secondary &&
          slideLinkExists(s.secondary.path, contentPaths, (slug) =>
            hasContentPage(slug as ContentSlug, locale),
          )
            ? { label: l10n(s.secondary.label), href: href(s.secondary.path, locale) }
            : undefined,
      },
    ];
  });
  const slides: HeroSlide[] = presetSlides.length
    ? presetSlides
    : [
        {
          tab: top?.name ?? "",
          eyebrow: t("heroEyebrow"),
          title: t("heroTitle", { store: site.name }),
          subtitle: t("heroSubtitle"),
          cta: top
            ? { label: t("heroCta", { category: top.name }), href: href(top.path, locale) }
            : { label: t("viewAll"), href: href("/", locale) },
        },
      ];
  const presetBanners = homeLists.heroBanners.flatMap((b): HeroBanner[] => {
    const c = node(b.category);
    return c
      ? [
          {
            eyebrow: opt(b.eyebrow),
            title: l10n(b.title),
            photo: data?.hero.get(b.category)?.photo,
            image: localisedImages(b, locale).image,
            artwork: b.artwork,
            art: <CategoryIcon name={c.icon} />,
            cta: { label: l10n(b.cta), href: ctaHref(b, c.path) },
          },
        ]
      : [];
  });
  const banners: HeroBanner[] = presetBanners.length
    ? presetBanners
    : tree.slice(1, 3).map((c) => ({
        eyebrow: t("bannerEyebrow"),
        title: c.name,
        art: <CategoryIcon name={c.icon} />,
        cta: { label: t("bannerCta"), href: href(c.path, locale) },
      }));
  const cards = data ? data.products.map(toCardProduct) : [];
  const grid = (products: CardProduct[], priorityCount = 0, gaList?: GaList) => (
    <ProductGrid
      products={products}
      locale={locale}
      t={tProduct}
      priorityCount={priorityCount}
      {...(gaList ? { gaList } : {})}
    />
  );
  // Every tab is rendered on the server (Tabs keeps inactive panels in the HTML, hidden), so the
  // cached page is the same for every visitor. Tabs without products are left out.
  const featuredRow = featured(cards, FEATURED);
  // "Hand-picked…" only when staff flagged products in the row (review of #951).
  const subtitle = featuredSubtitle(
    featuredRow,
    site.featuredSubtitle ? pickL10n(site.featuredSubtitle, locale) : undefined,
    t("featuredSubtitle"),
  );
  const tabs = [
    { id: "featured", label: t("all"), products: featuredRow },
    ...(data?.rows ?? []).flatMap((row): HomeTab[] => {
      const node = nodes.find((c) => c.id === row.id);
      return node
        ? [
            {
              id: node.handle,
              label: node.name,
              products: categoryRow(row.products.map(toCardProduct), ROW),
              more: {
                href: href(node.path, locale),
                label: t("viewAllIn", { category: node.name }),
              },
            },
          ]
        : [];
    }),
  ]
    .filter((tab) => tab.products.length)
    .slice(0, 1 + CATEGORY_TABS)
    .map(({ id, label, products, more }: HomeTab, i) => ({
      id,
      label,
      panel: more ? (
        // The grid keeps the section's width whatever its cards hold; only the link is centred.
        <div className="flex flex-col gap-5">
          {/* GA4 (issue 552): only the tab open on arrival is a viewed list; the others are hidden. */}
          {grid(products, 0, i === 0 ? { id: `home_${id}`, name: label } : undefined)}
          <ButtonLink href={more.href} variant="secondary" className="self-center">
            {more.label}
          </ButtonLink>
        </div>
      ) : (
        // The first row can be on the first phone screen (a hero without a photo): not lazy, as
        // it can be the LCP element (issue 1098).
        grid(products, 2, i === 0 ? { id: `home_${id}`, name: label } : undefined)
      ),
    }));
  const promos: PromoBanner[] = homeLists.promoBanners.flatMap((b) => {
    // A banner whose category this catalogue does not have is left out (no dead link).
    const node = tree.flatMap((c) => [c, ...c.children]).find((c) => c.handle === b.category);
    return node
      ? [
          {
            eyebrow: b.eyebrow ? pickL10n(b.eyebrow, locale) : undefined,
            title: pickL10n(b.title, locale) ?? b.title.en,
            cta: { label: pickL10n(b.cta, locale) ?? b.cta.en, href: ctaHref(b, node.path) },
            tone: b.tone,
            photo: data?.hero.get(b.category)?.photo,
            // A photo uploaded in admin (issue 1081) fills the circle instead.
            image: "image" in b ? b.image : undefined,
            art: <CategoryIcon name={node.icon} />,
          },
        ]
      : [];
  });
  // Guided shopping rows (198:178 Shop by place, 198:194 Shop by need): only tiles whose category
  // exists in this catalogue render (never a dead link).
  // A tile that names a ready-made package opens it on the builder hub while the builder is on.
  const builderOn = (await currentTheme(storefront?.theme)).flags.package_builder;
  // A "factory" tile opens the survey card only while the hub shows it (surveys not off). The
  // ready-made prices are shared and cached, so this asks the builder at most once a minute.
  const factoryShown =
    builderOn && site.shopByPlace.some((p) => p.package === "factory")
      ? surveyOffered(await readyPackagesPriced().catch(() => [])) !== null
      : false;
  const placeTiles = site.shopByPlace.flatMap((p) => {
    const c = node(p.category);
    const target = placeTileTarget(p, c?.path ?? null, builderOn, factoryShown);
    return target
      ? [
          {
            id: `${p.category}-${p.title.en}`,
            title: l10n(p.title),
            subtitle: opt(p.subtitle),
            href: href(target, locale),
            icon: <CategoryIcon name={p.icon ?? c?.icon} />,
          },
        ]
      : [];
  });
  const needTiles = homeLists.shopByNeed.flatMap((n) => {
    const c = node(n.category);
    return c
      ? [
          {
            id: `${n.category}-${n.title.en}`,
            title: l10n(n.title),
            subtitle: n.subtitle ? l10n(n.subtitle) : undefined,
            href: href(c.path, locale),
            photo: data?.hero.get(n.category)?.photo ?? null,
            art: <CategoryIcon name={n.icon ?? c.icon} />,
          },
        ]
      : [];
  });
  // Client-written About summary and first 4 FAQ items (198:369); omitted when the client has none.
  const aboutDoc = getContentDoc("about", locale);
  const aboutFromDoc = aboutDoc ? extractAboutSummary(aboutDoc.body, placeholders) : [];
  const aboutFallback = ownL10n(settings?.about, locale);
  const aboutParagraphs = aboutFromDoc.length ? aboutFromDoc : aboutFallback ? [aboutFallback] : [];
  const faqDoc = getContentDoc("faq", locale);
  const faqItems = faqDoc
    ? renderFaq(faqDoc, placeholders)
        .groups.flatMap((g) => g.items)
        .slice(0, HOME_FAQ_LIMIT)
    : [];

  const theme = await currentTheme(storefront?.theme);
  const trust = serviceHighlights(settings, locale, theme.flags.installation, tFooter, {
    kinds: TRUST_KINDS,
    // "Free delivery over ৳X" only when the shop set a threshold in admin (#964); else the
    // plain delivery claim.
    freeOver: storefront?.delivery?.free_over,
  });
  const heroLabels = {
    tabs: t("heroTabs"),
    starting: (price: string) => t("heroStarting", { price }),
    from: (price: string, note?: string) =>
      note ? t("heroFromNote", { price, note }) : t("heroFrom", { price }),
    carousel: {
      pause: t("heroPause"),
      play: t("heroPlay"),
      choose: t("heroChoose"),
      goTo: (n: number, total: number) =>
        t("heroSlideOf", { n: formatNumber(n), total: formatNumber(total) }),
    },
  };
  // Home layout preset (Admin → Theme & layout, issue 362; Figma 140:2277): the same sections
  // in another order and weight (homeLayoutPlan). Server components only, so no preset adds
  // browser code.
  const plan = homeLayoutPlan(theme.homeLayout, theme.hero);
  // The hero version the shop published (Admin → Theme & layout, issue 138). Each one is imported
  // only when chosen, so the client code of the others (hero A's slide tabs) is not sent. The
  // Deals-first layout shows the slides as three campaign tiles instead (140:4610).
  let hero: ReactNode;
  if (plan.campaignTiles) {
    const { CampaignTiles } = await import("../../components/home/CampaignTiles.tsx");
    hero = <CampaignTiles label={t("campaignTiles")} slides={slides} />;
  } else if (theme.hero === "b") {
    const [{ HeroB }, tHeader] = await Promise.all([
      import("../../components/home/HeroB.tsx"),
      getTranslations({ locale, namespace: "header" }),
    ]);
    hero = (
      <HeroB
        slides={slides}
        locale={locale}
        tHeader={tHeader}
        searchLabel={t("heroSearch")}
        shortcutsLabel={heroLabels.tabs}
        showroom={
          settings && addressLine(settings, locale)
            ? { label: t("showroomTitle"), href: href(routes.stores, locale) }
            : undefined
        }
        trustLabel={t("trust")}
        trust={trust}
      />
    );
  } else if (theme.hero === "c") {
    const { HeroC } = await import("../../components/home/HeroC.tsx");
    // The Quick quote beside the story, while the package builder is on.
    const widget = builderOn ? await heroQuoteWidget(locale) : undefined;
    hero = <HeroC slides={slides} banners={banners} labels={heroLabels} widget={widget} />;
  } else {
    const { Hero } = await import("../../components/home/Hero.tsx");
    hero = <Hero slides={slides} banners={banners} labels={heroLabels} />;
  }

  const flash = deal ? <FlashDeals deal={deal} locale={locale} t={t} tProduct={tProduct} /> : null;
  const categoryTiles = stripTiles(tree).map((c) => ({
    id: c.id,
    name: c.name,
    href: href(c.path, locale),
    icon: <CategoryIcon name={c.icon} />,
    photo: data?.hero.get(c.handle)?.photo ?? null,
  }));
  let categoriesSection: ReactNode;
  if (plan.categoryTiles) {
    const { CategoryTiles } = await import("../../components/home/CategoryTiles.tsx");
    categoriesSection = <CategoryTiles title={t("categories")} categories={categoryTiles} />;
  } else {
    categoriesSection = <CategoryStrip title={t("categories")} categories={categoryTiles} />;
  }

  return (
    <main id="main" className="mx-auto flex max-w-page flex-col gap-section px-gutter py-6">
      {jsonLd(
        organizationJsonLd({
          name: orgName,
          origin,
          logo: logoSetFrom(site.logos, `${origin}/brand/`, site.logo).light.src,
          settings,
        }),
      )}
      {jsonLd(
        websiteJsonLd({
          name,
          home: localeUrl("/", locale, origin),
        }),
      )}
      {/* Without the hero (Deals-first) the page keeps one h1: the shop's name. */}
      {plan.hero ? null : <h1 className="sr-only">{name}</h1>}

      {plan.flashFirst ? flash : null}

      {hero}

      {categoriesSection}

      {/* Hero B has the trust row under its scene (246:14493); the Editorial layout has none. */}
      {plan.trust ? <TrustStrip label={t("trust")} items={trust} /> : null}

      {plan.flashAfterTrust ? flash : null}

      <ShopByPlace title={t("shopByPlace")} items={placeTiles} />

      <ShopByNeed title={t("shopByNeed")} items={needTiles} />

      {/* Phone (TM-01 198:10630): four featured cards, no category chips. */}
      <section
        aria-labelledby="home-featured"
        className="flex flex-col gap-5 max-md:[&_[data-testid=product-grid]>li:nth-child(n+5)]:hidden max-md:[&_[role=tablist]]:hidden"
      >
        <SectionTitle
          id="home-featured"
          title={t("featured")}
          {...(subtitle ? { subtitle } : {})}
          {...(top ? { link: { href: href(top.path, locale), label: t("viewAll") } } : {})}
        />
        {data === null ? (
          <p role="status" className="text-fg-secondary">
            {t("unavailable")}
          </p>
        ) : tabs.length === 0 ? (
          <p className="text-fg-secondary">{t("empty")}</p>
        ) : (
          <Tabs variant="chip" label={t("productTabs")} items={tabs} />
        )}
      </section>

      {plan.promos ? <PromoBanners label={t("promos")} banners={promos} /> : null}

      <TopBrands
        title={t("topBrands")}
        brands={data?.topBrands ?? []}
        hrefOf={(handle) => href(brandPath(handle), locale)}
        countLabel={(count, n) =>
          count === 1 ? t("brandCountOne", { n }) : t("brandCountMany", { n })
        }
      />

      <ShowroomSection
        settings={settings}
        locale={locale}
        contactHref={hasContentPage("contact", locale) ? href(routes.contact, locale) : undefined}
        labels={{
          title: t("showroomTitle"),
          subtitle: t("showroomSubtitle"),
          contactCta: t("showroomContact"),
          locationTitle: t("showroomLocation"),
          directions: tFooter("directions"),
          hoursTitle: t("showroomHours"),
          closed: tFooter("closed"),
          talkTitle: t("showroomTalk"),
          callNow: t("showroomCallNow"),
          whatsappCta: t("showroomWhatsapp"),
          postcode: t("showroomPostcode"),
          mapPreview: t("showroomMap"),
          everyDay: t("showroomEveryDay"),
          status: {
            open: t("showroomOpenNow"),
            closed: t("showroomClosedNow"),
            today: t.raw("showroomToday") as string,
            closedNext: t.raw("showroomClosedNext") as string,
            closedToday: t("showroomClosedToday"),
          },
          everyDayExcept: t.raw("showroomEveryDayExcept") as string,
          day: (d: Weekday) => tDays(d),
        }}
      />

      <HomeGuides locale={locale} />

      <AboutFaqSection
        aboutTitle={t("aboutTitle", { store: name })}
        aboutParagraphs={aboutParagraphs}
        aboutLink={
          hasContentPage("about", locale)
            ? { href: href(routes.about, locale), label: t("aboutMore") }
            : undefined
        }
        faqTitle={t("faqTitle")}
        faqItems={faqItems}
        faqLink={
          hasContentPage("faq", locale)
            ? { href: href(routes.faq, locale), label: t("faqMore") }
            : undefined
        }
      />

      <WhatsAppFloat
        phone={settings?.whatsapp}
        label={t("whatsappLabel")}
        text={t("whatsappText")}
      />
    </main>
  );
}
