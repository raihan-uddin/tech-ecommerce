import { formatNumber, logoSetFrom, SectionTitle } from "@technova/ui";
import type { Metadata } from "next";
import type { Locale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { connection } from "next/server";
import type { ReactNode } from "react";
import { CategoryIcon } from "../../components/CategoryIcon.tsx";
import { serviceHighlights, TRUST_KINDS } from "../../components/highlights.ts";
import { AboutFaqSection } from "../../components/home/AboutFaqSection.tsx";
import { HomeGuides } from "../../components/home/HomeGuides.tsx";
import { HomeTabPanel } from "../../components/home/HomeTabPanel.tsx";
import { HomeTabs, type HomeTabItem } from "../../components/home/HomeTabs.tsx";
import { loadHomeTabs } from "../../lib/actions/home-tabs.tsx";
import { CATEGORY_TABS, categoryTabs, homeTabRows, type HomeTab } from "../../lib/home-tabs.ts";
import { CategoryStrip } from "../../components/home/CategoryStrip.tsx";
import { FlashDeals } from "../../components/home/FlashDeals.tsx";
import {
  localisedImages,
  type HeroBanner,
  type HeroSlide,
} from "../../components/home/HeroParts.tsx";
import { PromoBanners, type PromoBanner } from "../../components/home/PromoBanners.tsx";
import { ShopByNeed, ShopByPlace } from "../../components/home/ShopByGuided.tsx";
import { TrackHeroSignals } from "../../components/home/TrackHeroSignals.tsx";
import { ShowroomSection } from "../../components/home/ShowroomSection.tsx";
import { TopBrands } from "../../components/home/TopBrands.tsx";
import { TrustStrip } from "../../components/home/TrustStrip.tsx";
import { WhatsAppFloat } from "../../components/home/WhatsAppFloat.tsx";
import { localeUrl } from "../../i18n/alternates.ts";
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
  featured,
  featuredPool,
  featuredSubtitle,
  toCardProduct,
  type ProductRecord,
} from "../../lib/catalog/products.ts";
import {
  bannerLinkAllowed,
  heroPick,
  slideLinkExists,
  type HeroPick,
} from "../../lib/catalog/hero.ts";
import { bannerValues, fillBannerText } from "../../lib/banner-copy.ts";
import { toCampaigns } from "../../lib/catalog/campaigns.ts";
import { asContentDoc, showsPage } from "../../lib/cms/page-source.ts";
import {
  contentPaths,
  contentValues,
  hasContentPage,
  renderFaq,
  type ContentSlug,
} from "../../lib/content.ts";
import { resolveContentPage } from "../../lib/data/cms-pages.ts";
import { listCategories } from "../../lib/data/categories.ts";
import { listBrands } from "../../lib/data/facets.ts";
import { getFlashDeal } from "../../lib/data/flash-deal.ts";
import { catalogProducts } from "../../lib/data/catalog-memory.ts";
import { getBuyableHandles, listFeaturedProducts, listProducts } from "../../lib/data/products.ts";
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
import { placeBuilderHref } from "../../lib/builder/packages.ts";
import { sharedQuickPackage } from "../../lib/builder/server.ts";
import { PLACE_RANGE, PLACES } from "../../lib/builder/state.ts";
import { currentTheme } from "../../lib/theme-preview.ts";
import { EVERYONE, selectHeroSlides, usesHeroRules } from "@technova/clients/hero-rules";
import { effectiveHomeBanners, linkedSlideProducts } from "@technova/clients/home-banners";
import { organizationJsonLd, websiteJsonLd } from "../../lib/structured-data.ts";
import { siteAlternates } from "../../lib/bangla-site.ts";
import { listedProducts } from "../../lib/catalog/listing.ts";
import { getOutOfStockMode } from "../../lib/data/settings.ts";

// Home (T-01 198:4, M01 27:14731 / TM-01): hero, category tiles, trust strip, tabbed product
// rows, promo banners. Further sections (brands, showroom, FAQ) follow with Payload content.

// Two rows of five on desktop (198:230).
const FEATURED = 10;
// The products flagged `featured` in admin, whatever their age (issue 1118), then the newest
// products, a page at a time, until FEATURED indexable cards are available.
const PAGE = 100;
const MAX_SCAN = 500;
async function featuredCandidates() {
  const [flagged, newest] = await Promise.all([listFeaturedProducts(FEATURED), newestCandidates()]);
  return featuredPool<ProductRecord>(flagged, newest);
}

async function newestCandidates() {
  const all: ProductRecord[] = [];
  for (let offset = 0; offset < MAX_SCAN; offset += PAGE) {
    const { products, total } = await listProducts({ limit: PAGE, offset, order: "-created_at" });
    all.push(...products);
    const indexable = all.filter((p) => p.metadata?.seo_noindex !== true).length;
    if (indexable >= FEATURED || offset + PAGE >= total) break;
  }
  return all;
}

/** Hero C's compact Quick quote (package builder on): texts from the builder messages. */
async function heroQuoteWidget(locale: Locale) {
  const [{ HeroQuoteWidgetLazy }, t, start] = await Promise.all([
    import("../../components/builder/HeroQuoteWidgetLazy.tsx"),
    getTranslations({ locale, namespace: "builder" }),
    // The starting kit (home, four cameras) from the shared 60 s read: no viewer's IP, one build a
    // minute at most however many visit.
    sharedQuickPackage("home", { indoor: 2, outdoor: 2 }).catch(() => null),
  ]);
  return (
    <HeroQuoteWidgetLazy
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
    alternates: await siteAlternates("/", loc, origin, routing.locales),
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
  // The slides some visitors get instead (issue 139) need their photo and price too.
  const hero = new Set(
    [...home.heroSlides, ...home.heroCandidates, ...home.heroBanners].map((h) => h.category),
  );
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
          const { products, total } = await listProducts({ categoryIds: ids, limit, offset });
          all.push(...products);
          if (offset + limit >= total) {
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
 *
 * A slide linked to a product (issue 330) is left out while that product is out of stock or not
 * published; the next saved slide takes its place, and with none left the page shows its own
 * slide for the whole shop. `buyable` = the linked products a shopper can buy now, or null when
 * that could not be read (every slide stays).
 */
function homeBanners(setting: unknown, needSetting: unknown, buyable: Set<string> | null) {
  const home = effectiveHomeBanners(
    setting,
    {
      heroSlides: site.heroSlides,
      heroBanners: site.heroBanners,
      promoBanners: site.promoBanners,
    },
    Date.now(),
    buyable ? (handle) => buyable.has(handle) : undefined,
  );
  if (!home.valid) console.error("home_banners setting is invalid: client.json banners used");
  return { ...home, shopByNeed: shopByNeedTiles(needSetting, site.shopByNeed) };
}
type HomeBanners = ReturnType<typeof homeBanners>;

async function load(home: HomeBanners) {
  try {
    // Every product's categories (the sitemaps' cached read): which sub-categories fill the tabs
    // and which brands have published products for Top Brands.
    const [categories, products, catalogue, brands, mode] = await Promise.all([
      listCategories(),
      featuredCandidates(),
      catalogProducts(),
      loadBrandsSafe(),
      getOutOfStockMode(),
    ]);
    // With `hide` (issue 817) the category picks and Top Brands link to listings that have
    // something to show. The carousels themselves keep sold-out products.
    const all = listedProducts(catalogue, mode);
    const counts = categoryProductCounts(
      categories,
      all.map((p) => (p.categories ?? []).map((c) => c.id)),
    );
    const [rows, hero] = await Promise.all([
      homeTabRows(),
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
  // The linked products' stock is one cached read (tag `listing`: dropped on every stock change),
  // made only when a slide has a product, so the page stays static.
  const home = storefrontRead.then(async (s) => {
    const linked = linkedSlideProducts(s?.home_banners);
    const buyable = linked.length ? await getBuyableHandles(linked).catch(uncached) : null;
    return homeBanners(s?.home_banners, s?.shop_by_need, buyable);
  });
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
  // Banner copy may name the delivery fees (issue 1544): filled from the same settings checkout
  // reads; a sentence that cannot be filled is left out, a banner without its title, tab or
  // button text is not shown.
  const values = bannerValues(storefront?.delivery);
  const copy = (v?: { en: string; bn?: string | undefined }) =>
    v ? fillBannerText(l10n(v), values) : undefined;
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
  const toSlide = (s: (typeof homeLists.heroSlides)[number]): HeroSlide[] => {
    const c = node(s.category);
    const [tab, title, cta] = [copy(s.tab), copy(s.title), copy(s.cta)];
    if (!c || !tab || !title || !cta) return [];
    const pick = data?.hero.get(s.category);
    const secondaryLabel = s.secondary ? copy(s.secondary.label) : undefined;
    return [
      {
        tab,
        eyebrow: copy(s.eyebrow),
        title,
        subtitle: copy(s.subtitle),
        from: pick?.from,
        priceNote: copy(s.priceNote),
        photo: pick?.photo,
        // The shop's banner photo (client.json, issue 848), shown instead of the product photo.
        // Artwork (issue: banners with the words drawn in): the Bangla files on /bn when the
        // shop has them, each falling back to its English one.
        ...localisedImages(s, locale),
        artwork: s.artwork,
        cta: { label: cta, href: ctaHref(s, c.path) },
        // Only to a page this client has (an info page without text has no route).
        secondary:
          s.secondary &&
          secondaryLabel &&
          slideLinkExists(s.secondary.path, contentPaths, (slug) =>
            hasContentPage(slug as ContentSlug, locale),
          )
            ? { label: secondaryLabel, href: href(s.secondary.path, locale) }
            : undefined,
      },
    ];
  };
  // Dynamic hero rules (issue 139): every slide some visitor may see. This page, cached and the
  // same for everyone, shows the list of a visitor nothing is known about; the browser picks the
  // visitor's own list (HeroRules). Without a rule there are no candidates and nothing is sent.
  const candidates = homeLists.heroCandidates.flatMap((s) =>
    toSlide(s).map((slide) => ({
      // The English tab label names the slide in GA4, whatever the page's language.
      id: s.tab.en.toLowerCase().replace(/[^a-z0-9]+/g, "-") + (s.bucket === "b" ? "-b" : ""),
      name: s.tab.en,
      rule: { audience: s.audience, bucket: s.bucket },
      slide,
    })),
  );
  const shown = selectHeroSlides(
    candidates.map((c, i) => ({ ...c.rule, i })),
    EVERYONE,
  ).map((s) => s.i);
  const presetSlides = candidates.length
    ? shown.map((i) => candidates[i]!.slide)
    : homeLists.heroSlides.flatMap(toSlide);
  // With no slide for everyone the page shows its own slide, and no rule applies.
  const heroRules =
    shown.length && usesHeroRules(candidates.map((c) => c.rule))
      ? { candidates, shown }
      : undefined;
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
    const [title, cta] = [copy(b.title), copy(b.cta)];
    return c && title && cta
      ? [
          {
            eyebrow: copy(b.eyebrow),
            title,
            photo: data?.hero.get(b.category)?.photo,
            image: localisedImages(b, locale).image,
            artwork: b.artwork,
            art: <CategoryIcon name={c.icon} />,
            cta: { label: cta, href: ctaHref(b, c.path) },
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
  // Product tabs (198:217): "All" (the featured products), then the first five categories of
  // the category strip that have products. Only "All" is in the page: a category tab's cards
  // are loaded when a shopper is about to open it (issue 1449), from the same cached rows.
  const featuredRow = featured(cards, FEATURED);
  // "Hand-picked…" only when staff flagged products in the row (review of #951).
  const subtitle = featuredSubtitle(
    featuredRow,
    site.featuredSubtitle ? pickL10n(site.featuredSubtitle, locale) : undefined,
    t("featuredSubtitle"),
  );
  const categoryTabList = categoryTabs(data?.rows ?? [], locale, (category) =>
    t("viewAllIn", { category }),
  );
  const tabs: HomeTabItem[] = [
    ...(featuredRow.length
      ? [
          {
            id: "featured",
            label: t("all"),
            products: featuredRow,
          } satisfies HomeTab,
        ]
      : []),
    ...categoryTabList,
  ]
    .slice(0, 1 + CATEGORY_TABS)
    .map((tab, i) => ({
      id: tab.id,
      label: tab.label,
      ...(tab.more ? { more: tab.more } : {}),
      // The first tab is in the page. Its first row can be on the first phone screen (a hero
      // without a photo): not lazy, as it can be the LCP element (issue 1098). Under a hero
      // photo or artwork, that photo is the LCP image, so the cards do not compete with it for
      // the first bytes. GA4 (issue 552): only the tab open on arrival is a viewed list.
      ...(i === 0
        ? {
            panel: (
              <HomeTabPanel
                tab={tab}
                locale={locale}
                t={tProduct}
                priorityCount={tab.more || slides[0]?.image ? 0 : 2}
                gaList={{ id: `home_${tab.id}`, name: tab.label }}
              />
            ),
          }
        : {}),
    }));
  const promos: PromoBanner[] = homeLists.promoBanners.flatMap((b) => {
    // A banner whose category this catalogue does not have is left out (no dead link).
    const node = tree.flatMap((c) => [c, ...c.children]).find((c) => c.handle === b.category);
    const [title, cta] = [copy(b.title), copy(b.cta)];
    return node && title && cta
      ? [
          {
            eyebrow: copy(b.eyebrow),
            title,
            cta: { label: cta, href: ctaHref(b, node.path) },
            tone: b.tone,
            photo: data?.hero.get(b.category)?.photo,
            // A photo uploaded in admin (issue 1081) fills the circle instead.
            image: "image" in b ? b.image : undefined,
            art: <CategoryIcon name={node.icon} />,
          },
        ]
      : [];
  });
  // Guided shopping rows (198:178 Shop by place, 198:194 Shop by need).
  // Shop by place (issue 848): while the package builder is on, one tile per place of the builder
  // (its own list and labels), each opening the CCTV builder with that place answered. A client's
  // `home.shopByPlace` entry naming the place (`package`) may set its title, line and icon. With
  // the builder off, the configured category tiles as before (only categories that exist).
  const builderOn = (await currentTheme()).flags.package_builder;
  const tBuilder = builderOn ? await getTranslations({ locale, namespace: "builder" }) : null;
  const placeTiles = tBuilder
    ? PLACES.map((place) => {
        const own = site.shopByPlace.find((p) => p.package === place);
        return {
          id: `place-${place}`,
          title: own ? l10n(own.title) : tBuilder(`place_${place}`),
          subtitle: own?.subtitle
            ? l10n(own.subtitle)
            : tBuilder("placeRange", { range: PLACE_RANGE[place] }),
          href: placeBuilderHref(place, locale),
          icon: <CategoryIcon name={own?.icon ?? "camera"} />,
        };
      })
    : site.shopByPlace.flatMap((p) => {
        const c = node(p.category);
        return c
          ? [
              {
                id: `${p.category}-${p.title.en}`,
                title: l10n(p.title),
                subtitle: opt(p.subtitle),
                href: href(c.path, locale),
                icon: <CategoryIcon name={p.icon ?? c.icon} />,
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
  // Client-written About summary and first 4 FAQ items (198:369). A CMS draft is omitted
  // (the page 404s). No CMS document keeps the Markdown file (issue 530).
  const aboutResolved = await resolveContentPage("about", locale);
  const aboutDoc = asContentDoc(aboutResolved);
  const aboutFromDoc = aboutDoc ? extractAboutSummary(aboutDoc.body, placeholders) : [];
  const aboutFallback = ownL10n(settings?.about, locale);
  const aboutParagraphs = aboutFromDoc.length ? aboutFromDoc : aboutFallback ? [aboutFallback] : [];
  const faqResolved = await resolveContentPage("faq", locale);
  const faqDoc = asContentDoc(faqResolved);
  const faqItems = faqDoc
    ? renderFaq(faqDoc, placeholders)
        .groups.flatMap((g) => g.items)
        .slice(0, HOME_FAQ_LIMIT)
    : [];

  const theme = await currentTheme();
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
    hero = (
      <>
        <Hero slides={slides} banners={banners} labels={heroLabels} rules={heroRules} />
        {heroRules ? <TrackHeroSignals /> : null}
      </>
    );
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
    <main
      id="main"
      // The Editorial layout (140:3368) spaces its sections further apart on desktop: 64 px.
      className={`mx-auto flex max-w-page flex-col gap-section px-gutter py-6 ${plan.categoryTiles ? "lg:gap-16" : ""}`}
    >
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
          <HomeTabs
            items={tabs}
            load={loadHomeTabs.bind(null, locale)}
            labels={{
              list: t("productTabs"),
              loading: t("tabLoading"),
              error: t("tabError"),
              retry: t("tabRetry"),
            }}
          />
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
          showsPage(aboutResolved)
            ? { href: href(routes.about, locale), label: t("aboutMore") }
            : undefined
        }
        faqTitle={t("faqTitle")}
        faqItems={faqItems}
        faqLink={
          showsPage(faqResolved)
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
