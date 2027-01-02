import {
  Alert,
  Breadcrumb,
  ButtonLink,
  cx,
  formatNumber,
  formatPrice,
  PriceBoxes,
  priceBoxClass,
  SectionTitle,
  StockBadge,
  Tabs,
  type CompareAtProps,
} from "@technova/ui";
import { IconBell, IconCheck, IconPhone, IconWrench } from "@technova/ui/icons";
import type { Metadata } from "next";
import { NextIntlClientProvider, type Locale } from "next-intl";
import { getMessages, getTranslations } from "next-intl/server";
import Image from "next/image";
import { permanentRedirect } from "next/navigation";
import { Fragment } from "react";
import { WhatsAppFloat } from "../home/WhatsAppFloat.tsx";
import { localeUrl } from "../../i18n/alternates.ts";
import { routing } from "../../i18n/routing.ts";
import { buildCategoryTree, href, type CategoryNode } from "../../lib/catalog/categories.ts";
import { bundleItems } from "../../lib/catalog/bought-together.ts";
import { expectedDay, isExpected } from "../../lib/catalog/expected-date.ts";
import {
  atAGlance,
  hasOurTake,
  helpContact,
  reviewedDate,
  showsEnglishText,
  withPageText,
} from "../../lib/catalog/product-content.ts";
import { enoughHistory } from "../../lib/catalog/price-history.ts";
import { bulkTable } from "../../lib/catalog/quantity-prices.ts";
import {
  canAddToCart,
  productJsonLd,
  seoName,
  similarInStock,
  similarReason,
  specHeader,
  successorRedirectPath,
  toProductDetail,
  withVariant,
  type ProductDetail,
} from "../../lib/catalog/product-detail.ts";
import {
  indexableLocales,
  productIndexable,
  toCardProduct,
  type ProductRecord,
} from "../../lib/catalog/products.ts";
import { listCategories } from "../../lib/data/categories.ts";
import {
  getCardProductsByHandles,
  getProduct,
  getProductsByHandles,
  getSuccessorProduct,
  listProducts,
} from "../../lib/data/products.ts";
import { getPriceHistory } from "../../lib/data/price-history.ts";
import { getQuantityPrices } from "../../lib/data/quantity-prices.ts";
import { getProductFaq, getQuestions, getReviews } from "../../lib/data/reviews.ts";
import { productFaq, productFaqJsonLd } from "../../lib/reviews.ts";
import { getBusinessSettings, getStorefrontSettings } from "../../lib/data/settings.ts";
import { demandFlags } from "../../lib/demand.ts";
import { getWaitingCount } from "../../lib/data/waiting.ts";
import { canPickZone, deliveryFees, zoneFee, type DeliveryZone } from "../../lib/delivery-zone.ts";
import { hasShowroomInfo } from "../../lib/home-sections.ts";
import { usableCanonical } from "../../lib/catalog/canonical-guard.ts";
import { mayBeProductHandle } from "../../lib/product-handles.ts";
import { routes } from "../../lib/routes.ts";
import { socialMetadata } from "../../lib/seo-metadata.ts";
import { site, siteUrl } from "../../lib/site.ts";
import { breadcrumbListJsonLd, businessName } from "../../lib/structured-data.ts";
import { currentTheme } from "../../lib/theme-preview.ts";
import { vatNote } from "../../lib/vat.ts";
import { CardAdd } from "../listing/CardAdd.tsx";
import { ProductGrid } from "../ProductGrid.tsx";
import { NoPhoto } from "./NoPhoto.tsx";
import { NothingSimilar, OutOfStockPanel, RequestProductBox } from "../stock/Demand.tsx";
import { ExpectedDate } from "../stock/ExpectedDate.tsx";
import { QuickAdd } from "../stock/QuickAdd.tsx";
import { AddToCart } from "./AddToCart.tsx";
import { BoughtTogether } from "./BoughtTogether.tsx";
import { BulkPricing } from "./BulkPricing.tsx";
import { AtAGlance, HelpCard, OurTake, WarrantyCard } from "./ContentCards.tsx";
import { Downloads } from "./Downloads.tsx";
import { DeliveryCard } from "./DeliveryCard.tsx";
import { PriceAlert } from "./PriceAlert.tsx";
import { PriceHistory } from "./PriceHistory.tsx";
import { ProductFaq } from "./ProductFaq.tsx";
import { Gallery, VideoButton } from "./Gallery.tsx";
import {
  QUESTIONS_TAB,
  QuestionsPanel,
  RatingRow,
  REVIEWS_TAB,
  ReviewsPanel,
} from "./reviews/Reviews.tsx";
import { Share } from "./Share.tsx";
import { WishlistButton } from "../wishlist/WishlistButton.tsx";
import { CompareButton } from "../compare/CompareButton.tsx";
import { COMPARE_MAX } from "../../lib/compare.ts";
import { SimilarSideList } from "./SimilarSideList.tsx";
import { STAGE } from "./stage.ts";
import { StickyAnchor, type StickyProduct } from "./StickyBuyBar.tsx";
import { fitDescription, fitTitle } from "../../lib/seo-fit.ts";
import { seoTemplates } from "../../lib/seo-templates.ts";
import { TrackRecentView } from "./TrackRecentView.tsx";
import { TrackEvent } from "../analytics/TrackEvent.tsx";
import { itemFromProduct, itemsParams } from "../../lib/analytics.ts";
import { VariantProvider, VariantSelector, VariantSlot } from "./Variants.tsx";
import { siteAlternates } from "../../lib/bangla-site.ts";

// Product page /{handle} (technical-seo-spec §2; T-03 198:3333, M06 30:14923 / M26 137:1542).
// Server-rendered; only the gallery and the add-to-cart form are client components.

/** The longest length one line can hold (the cart action's limit). */
const MAX_METRES = 999;
/** Products checked for "similar in stock" (same category). */
const SIMILAR_POOL = 40;
const SIMILAR_SHOWN = 5;
/** Rows in the desktop "Similar Products" side list (T-03 198:3847), after the grid's ones. */
const SIMILAR_SIDE = 4;
/** Rows in the out-of-stock panel (#184: max 3). */
const SIMILAR_IN_PANEL = 3;
/** Shared key specs named in a similar product's reason line. */
const SHARED_SPECS = 2;

/**
 * The product for a single-segment path, or null. Categories win over products (lead decision:
 * "category wins"), so a handle that is also a category never resolves here. `cached`: see
 * getProduct. A segment that cannot be a handle (`wp-login.php`, `Admin`) is not looked up, unless
 * the catalogue list has it: scanner paths never reach the backend (issue 1484).
 */
export async function findProduct(segments: string[], locale: Locale, cached = true) {
  if (segments.length !== 1) return null;
  const handle = segments[0]!;
  if (!mayBeProductHandle(handle)) return null;
  const categories = await listCategories();
  if (categories.some((c) => c.handle === handle)) return null;
  const record = await getProduct(handle, [], { cached });
  if (!record) return null;
  const tree = buildCategoryTree(categories, locale);
  return { product: withPageText(toProductDetail(record, locale)), tree };
}

type Found = NonNullable<Awaited<ReturnType<typeof findProduct>>>;

/** Deepest category of the product in the menu tree, with its parent (for the breadcrumb). */
function categoryTrail(p: ProductDetail, tree: CategoryNode[]): CategoryNode[] {
  for (const top of tree) {
    const child = top.children.find((c) => p.categoryIds.includes(c.id));
    if (child) return [top, child];
  }
  const top = tree.find((c) => p.categoryIds.includes(c.id));
  return top ? [top] : [];
}

export async function productMetadata({ product: p }: Found, locale: Locale): Promise<Metadata> {
  const t = await getTranslations({ locale, namespace: "pdp" });
  const name = seoName(p);
  const noindex = !productIndexable(p.noindex, locale);
  // Own SEO text ?? the shop's template (issue 514) ?? the built-in text.
  const template = await seoTemplates("product", locale);
  // The built-in text gives up its less important parts until it fits (issue 1645).
  const tMeta = await getTranslations({ locale, namespace: "meta" });
  const ownTitle = p.seoTitle ?? template("title", { name });
  const { text: title, title: titleTag } = fitTitle(
    ownTitle ? [ownTitle] : [t("title", { name }), tMeta("titleShort", { name }), name],
    site.name,
  );
  const vars = { name: p.title, store: site.name };
  const description =
    p.seoDescription ??
    template("description", vars) ??
    fitDescription([t("metaDescription", vars), t("metaDescriptionShort", vars)]);
  const origin = siteUrl();
  // The override is dropped when its target is noindex, redirected or gone (issue 1324).
  const canonical = await usableCanonical(p.canonicalPath, p.handle, {
    isCategory: async (h) => (await listCategories()).some((c) => c.handle === h),
    product: async (h) => (mayBeProductHandle(h) ? getProduct(h) : null),
  });
  return {
    title: titleTag,
    description,
    // hreflang only between indexable versions (#258): none while /bn product pages are noindex.
    // Staff may point the canonical at another page of the shop (issue 304), in the same locale;
    // this page then has no hreflang set of its own (that is the canonical page's).
    alternates: canonical
      ? { canonical: localeUrl(canonical, locale, origin) }
      : await siteAlternates(p.path, locale, origin, indexableLocales(p.noindex, routing.locales)),
    ...socialMetadata({
      locale,
      title,
      description,
      url: localeUrl(p.path, locale, origin),
      image: p.ogImage ?? p.images[0],
      siteName: site.name,
    }),
    ...(noindex ? { robots: { index: false, follow: true } } : {}),
  };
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

/** Similar products in stock and, by product id, their records (for the reason line). */
async function loadSimilar(p: ProductDetail) {
  const categoryId = p.categoryIds[0];
  if (!categoryId) return { similar: [], more: [], records: new Map<string, ProductRecord>() };
  const res = await listProducts({
    categoryIds: [categoryId],
    limit: SIMILAR_POOL,
    withBrand: true,
  });
  const products: ProductRecord[] = res.products;
  const all = similarInStock(products.map(toCardProduct), p, SIMILAR_SHOWN + SIMILAR_SIDE);
  return {
    similar: all.slice(0, SIMILAR_SHOWN),
    // The side list (issue 907): the next ones, so no product is shown twice on the page.
    more: all.slice(SIMILAR_SHOWN),
    records: new Map(products.map((r) => [r.id, r])),
  };
}

export async function ProductPage({ found, locale }: { found: Found; locale: Locale }) {
  const { product: p, tree } = found;
  const successor =
    p.discontinued && p.successorId ? await getSuccessorProduct(p.successorId) : null;
  const redirectTarget = successorRedirectPath(p, successor, locale);
  if (redirectTarget) permanentRedirect(redirectTarget);
  const [
    t,
    tProduct,
    tCommon,
    tStock,
    messages,
    business,
    storefront,
    { similar, more, records },
    compared,
    boughtWith,
    quantityPrices,
    priceHistory,
    reviews,
    questions,
    faqQuestions,
    waiting,
  ] = await Promise.all([
    getTranslations({ locale, namespace: "pdp" }),
    getTranslations({ locale, namespace: "product" }),
    getTranslations({ locale, namespace: "common" }),
    getTranslations({ locale, namespace: "stock" }),
    getMessages({ locale }),
    getBusinessSettings(),
    getStorefrontSettings(),
    loadSimilar(found.product),
    // "Compare with" (issue 904): only the named products that exist and are published.
    getProductsByHandles(found.product.content.compareHandles),
    // Frequently Bought Together (issue 907): the staff's picks, with price and stock.
    getCardProductsByHandles(found.product.content.boughtWithHandles),
    // Bulk prices (issue 905): only for a client that sells with them.
    getQuantityPrices(found.product),
    // Price history (issue 905): recorded price changes of the variant the page opens with.
    getPriceHistory(found.product),
    // Approved reviews and answered questions (issue 903).
    getReviews(found.product.id, found.product.handle),
    getQuestions(found.product.id, found.product.handle),
    // The answered questions staff marked for the product FAQ (issue 327).
    getProductFaq(found.product.id, found.product.handle),
    // "N people are waiting for this" (issue 817), only on a sold-out product.
    getWaitingCount(found.product.id, found.product.handle, p.stock === "out_of_stock"),
  ]);
  const history = priceHistory.find((h) => h.variant_id === p.variantId)?.points ?? [];
  // Price alert (issue 905): for a variant that can be bought now, while the shop sends alert
  // emails. An out-of-stock product has Notify me instead.
  const priceAlert =
    demandFlags(storefront?.demand).notify &&
    p.variantId &&
    p.price !== null &&
    p.stock !== "out_of_stock" ? (
      <NextIntlClientProvider messages={{ stock: messages.stock, turnstile: messages.turnstile }}>
        <PriceAlert variantId={p.variantId} price={p.price} />
      </NextIntlClientProvider>
    ) : null;
  const alertLink = (className: string, label: string, bell = false) =>
    priceAlert ? (
      <a
        href="#price-alert"
        data-testid="price-alert-link"
        className={cx(
          "tap-target w-fit rounded-xs hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring",
          className,
        )}
      >
        {bell ? <IconBell size={16} className="shrink-0" /> : null}
        {label}
      </a>
    ) : null;
  const bulk = bulkTable(quantityPrices);
  const tReviews = await getTranslations({ locale, namespace: "reviews" });
  const tCart = await getTranslations({ locale, namespace: "cart" });
  const tCompare = await getTranslations({ locale, namespace: "compare" });
  // Theme & layout switches: installation wording, compare (issue 1426), wishlist (issue 1427).
  const shop = (await currentTheme()).flags;
  const origin = siteUrl();
  const vat = vatNote(storefront?.tax);
  // "Online" is only said while the shop takes online payment (issue 2106).
  const online = (storefront?.payment_marks?.length ?? 0) > 0;
  const trail = categoryTrail(p, tree);
  const crumbs = [
    { label: tCommon("home"), href: href("/", locale), path: "/" },
    ...trail.map((c) => ({ label: c.name, href: href(c.path, locale), path: c.path })),
    { label: p.title, path: p.path },
  ];
  const hotline = business?.hotline;
  const fees = deliveryFees(storefront?.delivery);
  const flags = demandFlags(storefront?.demand);
  // A discontinued model is not restocked, so there is nothing to notify about (issue 314).
  const demand = { ...flags, notify: flags.notify && !p.discontinued };
  // Store pickup switched off in Theme & layout (issue 1434): no pickup line.
  const pickupOn = (await currentTheme()).flags.store_pickup;
  const fee = (amount: number | undefined) =>
    amount === undefined ? undefined : amount === 0 ? t("free") : formatPrice(amount);
  // Delivery Options (T-03 198:3769; issue 906): fees only from the storefront settings.
  const zoneView = (zone: DeliveryZone, name: string) => {
    const amount = zoneFee(fees, zone);
    return { name, fee: amount === undefined ? "" : fee(amount)! };
  };
  const delivery = (className: string) => (
    <DeliveryCard
      className={className}
      {...(canPickZone(fees)
        ? {
            zones: {
              inside: zoneView("inside", t("zoneInside")),
              outside: zoneView("outside", t("zoneOutside")),
            },
          }
        : {
            fallbackRows: [
              { title: t("insideDhaka"), fee: fees.inside },
              { title: t("outsideDhaka"), fee: fees.outside },
            ].map((r) => ({
              title: r.title,
              text: [t("courier"), fee(r.fee)].filter(Boolean).join(" · "),
            })),
          })}
      {...(fees.freeOver !== null
        ? { freeLine: t("freeOver", { amount: formatPrice(fees.freeOver) }) }
        : {})}
      pickup={
        pickupOn
          ? {
              title: t("pickup"),
              // "Free · See our stores" fits one line of the 300 px column; the place is in the title.
              text: fee(fees.pickup) ?? t("pickupText"),
              ...(hasShowroomInfo(business, locale)
                ? { link: { href: href(routes.stores, locale), label: t("ourStores") } }
                : {}),
            }
          : undefined
      }
      cod={{ title: t("cod"), text: t("codText") }}
      labels={{
        title: t("delivery"),
        homeDelivery: t("homeDelivery"),
        deliverTo: t("deliverTo"),
        change: t("changeZone"),
        area: t("deliveryArea"),
      }}
    />
  );
  // The green line under a similar product: facts both products share, or nothing.
  const reason = (id: string) => {
    const other = records.get(id);
    return other
      ? similarReason(p, other, SHARED_SPECS, {
          sameBrand: tStock("sameBrand"),
          sameSpecs: (specs) => tStock("sameSpecs", { specs }),
        })
      : null;
  };
  // Content cards (issue 904): each one only with data behind it, else nothing at all.
  const content = p.content;
  const compareLinks = compared
    .filter((c) => c.id !== p.id)
    .map((c) => ({
      href: href(`/${c.handle}`, locale),
      label: t("compareLink", { title: c.title }),
    }));
  const warrantyText = p.warrantyMonths
    ? t("warrantyMonths", { months: String(p.warrantyMonths) })
    : null;
  // Product video (issue 907; issue 733): YouTube (privacy mode), Vimeo (do-not-track) or an MP4
  // from the shop's media host, played on the page once the shopper taps play.
  const video = content.video
    ? {
        source: content.video,
        label: t("videoPlay", { title: p.title }),
        short: t("video"),
        title: t("videoTitle", { title: p.title }),
        watch: content.video.kind === "vimeo" ? t("videoWatchVimeo") : t("videoWatch"),
        newTab: t("newTab"),
        close: t("close"),
      }
    : null;
  // The 360° view (issue 733): only with the staff's photos; opened from the gallery.
  const view360 = content.view360.length
    ? {
        frames: content.view360,
        chip: t("view360"),
        open: t("view360Open", { title: p.title }),
        labels: {
          title: t("view360Title", { title: p.title }),
          slider: t("view360Slider", { title: p.title }),
          angles: content.view360.map((_, i) =>
            t("view360Angle", { n: String(i + 1), total: String(content.view360.length) }),
          ),
          turnLeft: t("view360Left"),
          turnRight: t("view360Right"),
          hint: t("view360Hint"),
          close: t("close"),
        },
      }
    : null;
  // Frequently Bought Together (issue 907): only with one variant to add (no option to choose)
  // and a price and stock for this product, and at least one listed product that can be sold.
  const bundle = bundleItems(boughtWith.map(toCardProduct), p.id);
  const bundleOwn =
    !p.variants.length &&
    canAddToCart(p) &&
    // "One of each": a cable with a minimum length is added from its own stepper instead.
    p.minQuantity === 1 &&
    // Known stock only, as for the listed products: Medusa would refuse this line otherwise.
    (p.stock === "in_stock" || p.stock === "low_stock") &&
    p.price !== null &&
    p.variantId
      ? { variantId: p.variantId, price: p.price }
      : null;
  // Need help choosing? (198:3877): WhatsApp chat or the hotline, whichever the settings have.
  const helpMessage = t("helpChatMessage", {
    title: p.title,
    url: localeUrl(p.path, locale, origin),
  });
  const help = helpContact(business, helpMessage);
  const glanceData = atAGlance(p);
  const glance = (className: string) =>
    glanceData ? (
      <AtAGlance
        title={t("atAGlance")}
        glance={glanceData}
        yes={t("yes")}
        no={t("no")}
        className={className}
      />
    ) : null;
  const specsId = "product-specs";
  const category = trail.at(-1);
  // Chips above the title (198:3362): 22 high, padding 3/8.
  // Phones (TM-03 198:10987): fully rounded, 11 px, padding 5/10.
  const phoneChip =
    "max-md:rounded-full max-md:px-2.5 max-md:py-1.25 max-md:text-micro max-md:leading-3.5";
  const chip = cx(
    "tap-target rounded-badge bg-brand-primary-soft px-2 py-0.75 text-caption font-semibold text-brand-primary-text hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring",
    phoneChip,
  );
  // Tablet grid cells (see the section below): the photo beside rows 1 to 6; the blocks after
  // the buttons go full width under the two columns, in their HTML order.
  // With option chips (`data-variants` on the section) the right column has one more row.
  const galleryCell =
    "md:max-lg:col-start-1 md:max-lg:row-start-1 md:max-lg:row-span-6 md:max-lg:in-data-variants:row-span-7";
  const below = "md:max-lg:col-span-2";
  // Key features: inside the info column on desktop (198:3384), a card of its own below it.
  const features = (className: string) =>
    p.features.length ? (
      <div className={className}>
        <h2 className="text-body-lg font-bold text-fg-primary lg:text-body lg:font-semibold">
          {t("keyFeatures")}
        </h2>
        <ul lang="en" className="flex flex-col gap-2 lg:gap-1.5">
          {p.features.map((f, i) => (
            <li
              key={i}
              className="flex items-start gap-2 text-body text-fg-primary lg:text-fg-secondary"
            >
              <IconCheck size={14} className="mt-0.75 shrink-0 text-status-success-text" />
              {f}
            </li>
          ))}
        </ul>
        <a
          href={`#${specsId}`}
          className="tap-target w-fit rounded-xs text-body font-semibold text-brand-primary-text hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
        >
          {t("viewSpecs")} ↓
        </a>
      </div>
    ) : null;

  // Panels under the tabs (T-03 198:3482, 198:3555): each its own card, padding 24 + border, with
  // a 24/32 heading. Phones (TM-03 198:11023): radius 14.
  const panelCard =
    "rounded-card-phone border border-line-default bg-surface-card md:rounded-card md:p-6";
  const panelTitle = "pb-3 text-h3 text-fg-primary md:text-h2";
  // Spec rows: label column 240 and rows 43 high on desktop; label 100 and 13 px text on phones,
  // where the rows run to the card edge and the tab already names the table.
  const specPanel = (
    <div className={panelCard}>
      {/* 198:3483: the title, and the spec sheet link when the product has a PDF. */}
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 md:pb-4">
        <h2 className="text-h2 text-fg-primary max-md:sr-only">{t("specification")}</h2>
        {content.specPdf ? (
          <a
            href={content.specPdf}
            target="_blank"
            rel="noopener noreferrer"
            className="tap-target rounded-xs text-body font-semibold text-brand-primary-text hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring max-md:px-3.5 max-md:py-2.75"
          >
            {t("specSheet")}
            <span className="sr-only"> ({t("newTab")})</span>
          </a>
        ) : null}
      </div>
      {p.specs.length ? (
        <table className="w-full border-separate border-spacing-0 text-body-sm md:text-body">
          <caption className="sr-only">{t("specification")}</caption>
          <tbody lang="en">
            {p.specs.map((row, i) => {
              // 198:3486: a header row where a spec table group starts, and "Other" before the
              // ungrouped rows (issue 1500); desktop only, phones (TM-03 198:11023) keep the list.
              const header = specHeader(p.specs, i, t("specOther"));
              return (
                <Fragment key={i}>
                  {header ? (
                    <tr className="max-md:hidden">
                      <th
                        colSpan={2}
                        scope="colgroup"
                        lang={locale}
                        className="rounded-sm bg-brand-primary-soft px-4 py-2.5 text-left font-semibold text-brand-primary-text"
                      >
                        {header}
                      </th>
                    </tr>
                  ) : null}
                  <tr className="*:border-b *:border-line-default max-md:last:*:border-b-0">
                    <th
                      scope="row"
                      className="w-31 py-2.75 pr-2.5 pl-3.5 text-left align-top font-normal text-fg-secondary md:w-64 md:pr-0 md:pl-4"
                    >
                      {row.label}
                    </th>
                    <td className="py-2.75 pr-3.5 font-medium text-fg-primary md:pr-4">
                      {row.value ?? (row.bool ? t("yes") : t("no"))}
                    </td>
                  </tr>
                </Fragment>
              );
            })}
          </tbody>
        </table>
      ) : (
        <p className="p-3.5 text-fg-secondary md:p-0">{t("noSpecs")}</p>
      )}
      {content.downloads.length ? (
        <div className="p-3.5 md:p-0 md:pt-8">
          <Downloads
            items={content.downloads}
            labels={{ title: t("downloads"), pdf: t("pdfFile"), newTab: t("newTab") }}
          />
        </div>
      ) : null}
    </div>
  );

  // Product FAQ (issue 327): the block and its FAQPage markup come from the same rows.
  // `shopName`: who answered when it was the shop, or a staff name that cannot be shown (issue 1736).
  const shopName = businessName(business, site.name, locale);
  const faq = productFaq(faqQuestions, shopName);
  const faqLd = productFaqJsonLd(faq);

  // Call for price: BreadcrumbList only (no Offer = no valid Product).
  const productLd = productJsonLd(p, {
    url: localeUrl(p.path, locale, origin),
    imageBase: origin,
    seller: site.name,
    reviews,
    customer: tReviews("customer"),
    delivery: fees,
    returnDays: business?.support?.return_period_days ?? null,
  });

  // Everything that depends on the chosen variant, for one variant (`p` is the product with that
  // variant's price, stock, SKU and photos): a product with several variants renders these once
  // per variant, and the selector shows one (issue 849).
  const parts = (p: ProductDetail) => {
    const out = p.stock === "out_of_stock";
    // Per variant (issue 840): a cable can have a per-metre variant and a coil.
    const priceUnit = p.perMetre ? (
      <span className="text-caption text-fg-secondary"> {tProduct("perMetre")}</span>
    ) : null;
    // The rule the cart enforces, said up front, and how the length is shipped.
    const metreNote = p.perMetre ? (
      <p data-testid="metre-note" className="text-caption text-fg-secondary">
        {p.minQuantity > 1 || p.quantityStep > 1
          ? `${t("metreRule", { min: String(p.minQuantity), step: String(p.quantityStep) })} `
          : null}
        {t("onePiece")}
      </p>
    ) : null;
    const stockLabel = out
      ? tProduct("outOfStock")
      : p.stock === "low_stock"
        ? p.quantity !== undefined
          ? tProduct("lowStock", { count: p.quantity })
          : tProduct("lowStockShort")
        : t("inStock");
    const compare: CompareAtProps = p.compareAt
      ? { compareAt: p.compareAt, compareAtLabel: tProduct("previousPrice") }
      : {};
    const total = p.images.length;
    // Desktop sticky bar (F-03b 252:43466): the first photo, decorative next to the title.
    const sticky: StickyProduct = {
      title: p.title,
      thumb: p.images[0] ? (
        <Image
          src={p.images[0]}
          alt=""
          width={80}
          height={80}
          sizes="40px"
          unoptimized={p.images[0].endsWith(".svg")}
          className="size-10 shrink-0 rounded-md border border-line-default object-contain"
        />
      ) : (
        <span className="size-10 shrink-0 overflow-hidden rounded-md border border-line-default">
          <NoPhoto iconSize={16} />
        </span>
      ),
    };

    // The product row on top of the request form (S-03 235:10557): name and a 52 px photo.
    const requested = {
      title: p.title,
      image: p.images[0] ? (
        <Image
          src={p.images[0]}
          alt=""
          width={104}
          height={104}
          sizes="52px"
          unoptimized={p.images[0].endsWith(".svg")}
          className="size-full object-contain"
        />
      ) : (
        <NoPhoto iconSize={20} />
      ),
    };
    return {
      // Read out by the selector after a change: the price and the stock state.
      summary: [
        p.price === null
          ? tProduct("callForPrice")
          : p.perMetre
            ? `${formatPrice(p.price)} ${tProduct("perMetre")}`
            : formatPrice(p.price),
        stockLabel,
      ]
        .filter(Boolean)
        .join(", "),
      gallery: total ? (
        <Gallery
          // A variant with its own photos starts again at its first one.
          key={p.images.join()}
          className={galleryCell}
          images={p.images}
          {...(video ? { video } : {})}
          {...(view360 ? { view360 } : {})}
          labels={{
            region: t("photos"),
            alts: p.images.map((_, i) =>
              t("photoAlt", { title: p.title, n: String(i + 1), total: String(total) }),
            ),
            show: p.images.map((_, i) => t("showPhoto", { n: String(i + 1) })),
            zoom: t("zoom"),
            zoomHover: t("zoomHover"),
            close: t("close"),
            previous: t("previousPhoto"),
            next: t("nextPhoto"),
            counts: p.images.map((_, i) =>
              t("photoCount", { n: String(i + 1), total: String(total) }),
            ),
          }}
        />
      ) : (
        <div className={cx("flex flex-col gap-3.5", galleryCell)}>
          <div className={STAGE}>
            <NoPhoto label={tProduct("noPhoto")} />
          </div>
          {/* No photos yet: the product video is still offered (issue 907). */}
          {video ? <VideoButton video={video} /> : null}
        </div>
      ),
      info: (
        <>
          {/* Chips: phone and desktop. The tablet frame has a stock line under the price. */}
          <div className="flex flex-wrap items-center gap-1.5 md:max-lg:hidden lg:gap-2">
            {p.brand ? (
              <a
                href={`${href(routes.search, locale)}?q=${encodeURIComponent(p.brand.name)}`}
                className={chip}
              >
                {p.brand.name}
              </a>
            ) : null}
            {/* The product's own (deepest) category, as in 198:3365. */}
            {category ? (
              <a href={href(category.path, locale)} className={cx(chip, "max-md:hidden")}>
                {category.name}
              </a>
            ) : null}
            {/* Unknown stock (no stock_state from the backend): no badge. */}
            {p.stock ? (
              <StockBadge state={p.stock} variant="chip" className={phoneChip}>
                {stockLabel}
              </StockBadge>
            ) : null}
            {p.discontinued ? (
              <span className="text-caption text-fg-secondary">
                {tProduct(out ? "discontinuedOut" : "discontinued")}
              </span>
            ) : null}
          </div>

          {/* English, or on /bn the Bangla name when staff wrote one (issue 303). */}
          <h1
            lang={found.product.titleLang}
            className="text-h4 text-fg-primary md:max-lg:col-start-2 md:max-lg:row-start-1 lg:text-h2"
          >
            {p.title}
          </h1>

          {p.model || p.sku || reviews.summary.count || questions.count ? (
            // T-03 198:3371: rating, reviews and questions (issue 903), then model and SKU.
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-caption font-medium text-fg-secondary md:max-lg:col-start-2 md:max-lg:row-start-2 lg:text-body lg:font-normal">
              <RatingRow
                reviews={reviews}
                questions={questions}
                locale={locale}
                target={`#${specsId}`}
                className="flex flex-wrap items-center gap-x-4 gap-y-1 text-body"
              />
              {p.model ? <span>{t("model", { model: p.model })}</span> : null}
              {p.sku ? <span>{t("sku", { sku: p.sku })}</span> : null}
            </div>
          ) : null}

          {features("hidden flex-col gap-1.5 lg:flex")}

          {p.price === null ? (
            // Call for price: no amount and no Add to cart (ADR 0008 §4). When not out of stock,
            // the sticky bar mirrors the call action once this box scrolls away (issue 906).
            <StickyAnchor
              product={sticky}
              className="flex flex-col gap-3 rounded-card border border-line-strong bg-surface-page p-4 md:max-lg:col-start-2 md:max-lg:row-start-3"
              bar={
                out ? undefined : (
                  <>
                    <span className="shrink-0 text-price text-fg-primary">
                      {tProduct("callForPrice")}
                    </span>
                    {hotline ? (
                      <ButtonLink
                        href={`tel:${hotline.replace(/[^\d+]/g, "")}`}
                        variant="accent"
                        icon={<IconPhone size={18} />}
                        className="tap-target shrink-0"
                      >
                        {t("call", { phone: hotline })}
                      </ButtonLink>
                    ) : null}
                  </>
                )
              }
            >
              <p className="text-h4 text-fg-primary">{tProduct("callForPrice")}</p>
              <p className="text-body text-fg-secondary">{t("callForPriceNote")}</p>
              {hotline ? (
                <ButtonLink
                  href={`tel:${hotline.replace(/[^\d+]/g, "")}`}
                  size="lg"
                  variant="accent"
                  icon={<IconPhone size={18} />}
                >
                  {t("call", { phone: hotline })}
                </ButtonLink>
              ) : null}
            </StickyAnchor>
          ) : (
            <>
              {/* Phone: its own price card (TM-03 198:10994). Tablet: the price alone (255:33050). */}
              <div className="flex flex-col gap-1 max-md:rounded-card-phone max-md:border max-md:border-line-default max-md:bg-surface-card max-md:p-3.5 md:max-lg:col-start-2 md:max-lg:row-start-3 lg:hidden">
                <p className="flex flex-wrap items-center gap-x-2">
                  <span className="text-h2 text-brand-accent-text tabular-nums md:text-fg-primary">
                    {formatPrice(p.price)}
                  </span>
                  {/* A sale shows what it cost before, as the product cards do (issue 2106). */}
                  {!out && p.compareAt && p.compareAt > p.price ? (
                    <s className="text-caption text-fg-muted tabular-nums">
                      <span className="sr-only">{tProduct("previousPrice")}: </span>
                      {formatPrice(p.compareAt)}
                    </s>
                  ) : null}
                  <span className="text-caption text-fg-secondary md:hidden">
                    {online ? t("cashOnline") : t("cashOnly")}
                  </span>
                  {priceUnit}
                </p>
                {metreNote}
                {p.card || demand.request ? (
                  <p className="text-body-sm text-fg-secondary md:hidden">
                    {[
                      p.card ? t("cardPriceLine", { price: formatPrice(p.card) }) : null,
                      demand.request ? t("bulkOnRequest") : null,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                ) : null}
                {vat ? (
                  <p className="text-caption text-fg-secondary">
                    {tCommon(vat.key, { rate: vat.rate })}
                  </p>
                ) : null}
              </div>
              {/* The price boxes: desktop only (TT-03 and TM-03 have none). */}
              <div className="hidden flex-col gap-1 lg:flex">
                <PriceBoxes
                  cash={p.price}
                  card={p.card}
                  cashLabel={online ? t("cashPrice") : t("cashPriceOnly")}
                  cardLabel={t("cardPrice")}
                  cardNote={t("cardNote")}
                  // Out of stock (S-02 235:9629): the same boxes and colours, no former price.
                  {...(out ? {} : compare)}
                >
                  {/* Bulk price (198:3414): opens the Request this product form, when the shop
                    takes product requests. */}
                  {demand.request && p.variantId ? (
                    <NextIntlClientProvider
                      messages={{ stock: messages.stock, turnstile: messages.turnstile }}
                    >
                      <RequestProductBox
                        variantId={p.variantId}
                        product={requested}
                        alsoNotify={out && demand.notify}
                        className={`${priceBoxClass} hover:border-line-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring`}
                      >
                        <span className="text-caption font-semibold text-fg-secondary">
                          {t("bulkPrice")}
                        </span>
                        <span className="text-h4 text-fg-primary">{t("getQuote")}</span>
                        <span className="text-caption font-semibold text-brand-primary-text">
                          {t("bulkLink")} →
                        </span>
                      </RequestProductBox>
                    </NextIntlClientProvider>
                  ) : null}
                </PriceBoxes>
                {priceUnit}
                {metreNote}
                {/* 198:3422, beside the price boxes. */}
                {alertLink(
                  "text-caption font-semibold text-brand-primary-text",
                  t("setPriceAlert"),
                )}
                {vat ? (
                  <p className="text-caption text-fg-secondary">
                    {tCommon(vat.key, { rate: vat.rate })}
                  </p>
                ) : null}
              </div>
            </>
          )}

          {/* Tablet (255:33051): the stock state as a line under the price. */}
          {p.stock ? (
            <div className="hidden md:max-lg:col-start-2 md:max-lg:row-start-4 md:max-lg:block">
              <StockBadge state={p.stock} className="text-body-sm font-semibold">
                {stockLabel}
              </StockBadge>
              {p.discontinued ? (
                <span className="ml-2 text-caption text-fg-secondary">
                  {tProduct(out ? "discontinuedOut" : "discontinued")}
                </span>
              ) : null}
            </div>
          ) : null}
        </>
      ),
      buy: (
        <>
          {p.discontinued ? (
            <Alert
              variant="warning"
              title={tProduct("discontinuedHeadline")}
              data-testid="discontinued-banner"
            >
              <p>{tProduct(out ? "discontinuedOut" : "discontinued")}</p>
              {successor ? (
                <p className="mt-1">
                  {tProduct("seeNewerModel")}{" "}
                  <a
                    href={href(`/${successor.handle}`, locale)}
                    lang="en"
                    className="font-semibold text-fg-primary underline underline-offset-2 hover:text-brand-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
                  >
                    {successor.title}
                  </a>
                </p>
              ) : null}
            </Alert>
          ) : null}
          {canAddToCart(p) && p.price !== null && p.variantId ? (
            // The cart drawer (opened after an add) reads the "cart" messages.
            <NextIntlClientProvider messages={{ cart: messages.cart }}>
              <AddToCart
                // Another variant: the quantity starts again at 1 (its stock may be lower).
                key={p.variantId}
                variantId={p.variantId}
                min={p.minQuantity}
                step={p.quantityStep}
                max={p.quantity ?? (p.perMetre ? MAX_METRES : undefined)}
                locale={locale}
                sticky={sticky}
                cartHref={href(routes.cart, locale)}
                stickyPrice={
                  <span className="flex items-baseline gap-1.5">
                    <span className="text-price text-brand-accent-text tabular-nums">
                      {formatPrice(p.price)}
                    </span>
                    {priceUnit}
                  </span>
                }
                labels={{
                  quantity: p.perMetre ? t("quantityMetres") : t("quantity"),
                  decrease: t("decrease"),
                  increase: t("increase"),
                  ...(p.perMetre ? { unit: t("metres") } : {}),
                  addToCart: t("addToCart"),
                  buyNow: t("buyNow"),
                  added: t("added"),
                  viewCart: t("viewCart"),
                  error: t("addError"),
                  stock: tCart("stock"),
                }}
              />
            </NextIntlClientProvider>
          ) : null}

          {out && p.variantId ? (
            // Out of stock (#184-#187): Notify me + Request this product + similar in stock.
            <NextIntlClientProvider
              messages={{
                stock: messages.stock,
                cart: messages.cart,
                turnstile: messages.turnstile,
              }}
            >
              <OutOfStockPanel
                variantId={p.variantId}
                notify={demand.notify}
                request={demand.request}
                waiting={waiting}
                // A discontinued model is not restocked: no date beside "will not be restocked".
                {...(!p.discontinued && p.expectedDate && isExpected(p.expectedDate)
                  ? {
                      expected: (
                        <ExpectedDate date={p.expectedDate}>
                          {tProduct("expectedAround", {
                            date: expectedDay(p.expectedDate, locale),
                          })}
                        </ExpectedDate>
                      ),
                    }
                  : {})}
                sticky={sticky}
                status={stockLabel}
                {...(p.price !== null ? { price: formatPrice(p.price), priceUnit } : {})}
                product={{
                  ...requested,
                  ...(p.price !== null
                    ? { lastPrice: tStock("lastPrice", { price: formatPrice(p.price) }) }
                    : {}),
                }}
              >
                {similar.length ? (
                  // S-02 235:10526: rows on a tinted panel. Tablets (S-07 252:16480): a white card
                  // with the products as three cards in a row.
                  <section
                    aria-labelledby="similar-now"
                    className="flex flex-col gap-2.5 rounded-card-phone bg-brand-primary-soft p-5 md:max-lg:col-span-2 md:max-lg:border md:max-lg:border-line-default md:max-lg:bg-surface-card md:max-lg:p-4"
                  >
                    <h2
                      id="similar-now"
                      className="text-body-lg leading-5.5 font-bold text-brand-primary-text md:max-lg:leading-6 md:max-lg:text-fg-primary"
                    >
                      {tStock("similarTitle")}
                    </h2>
                    <ul className="flex flex-col gap-2.5 md:max-lg:grid md:max-lg:grid-cols-3 md:max-lg:gap-3">
                      {similar.slice(0, SIMILAR_IN_PANEL).map((s) => (
                        <li
                          key={s.id}
                          // The whole row opens the product (issue 761): the title alone can be
                          // truncated to a few characters next to the price and the button.
                          className="relative flex items-center gap-3 rounded-xl bg-surface-card p-2.5 large-text:flex-wrap md:max-lg:flex-col md:max-lg:items-stretch md:max-lg:gap-1.5 md:max-lg:border md:max-lg:border-line-default md:max-lg:p-3"
                        >
                          <span className="size-13 shrink-0 overflow-hidden rounded-lg border border-line-default bg-surface-card md:max-lg:h-30 md:max-lg:w-full">
                            {s.image ? (
                              <Image
                                src={s.image}
                                alt=""
                                width={240}
                                height={240}
                                sizes="(min-width: 768px) and (max-width: 1023px) 30vw, 52px"
                                unoptimized={s.image.endsWith(".svg")}
                                className="size-full object-contain"
                              />
                            ) : (
                              <NoPhoto iconSize={20} />
                            )}
                          </span>
                          <span className="flex min-w-0 flex-1 flex-col gap-0.5 large-text:basis-2/3 md:max-lg:flex-none md:max-lg:gap-1.5">
                            <a
                              lang="en"
                              href={href(s.path, locale)}
                              className="truncate text-body font-semibold text-fg-primary after:absolute after:inset-0 after:rounded-xl hover:text-brand-primary-text focus-visible:outline-2 focus-visible:outline-focus-ring md:max-lg:line-clamp-2 md:max-lg:text-body-sm md:max-lg:whitespace-normal"
                            >
                              {s.title}
                            </a>
                            {/* Only what both products really share (brand, equal key specs). */}
                            {reason(s.id) ? (
                              <span className="truncate text-caption text-status-success-text md:max-lg:font-medium">
                                {reason(s.id)}
                              </span>
                            ) : null}
                          </span>
                          {s.price !== null ? (
                            <span className="shrink-0 text-price-sm leading-5.25 text-fg-primary tabular-nums md:max-lg:text-body-lg md:max-lg:font-bold">
                              {formatPrice(s.price)}
                            </span>
                          ) : null}
                          {s.price !== null && s.variantId ? (
                            <QuickAdd
                              variantId={s.variantId}
                              quantity={s.minQuantity}
                              label={
                                <>
                                  <span className="md:max-lg:hidden">{tStock("add")}</span>
                                  <span className="hidden md:max-lg:inline">
                                    {tStock("addToCart")}
                                  </span>
                                </>
                              }
                              addedLabel={tStock("added")}
                              ariaLabel={tStock("addTo", { title: s.title })}
                            />
                          ) : null}
                        </li>
                      ))}
                    </ul>
                  </section>
                ) : (
                  <NothingSimilar
                    variantId={p.variantId}
                    product={requested}
                    alsoNotify={demand.notify}
                    request={demand.request}
                  />
                )}
              </OutOfStockPanel>
            </NextIntlClientProvider>
          ) : null}
        </>
      ),
    };
  };
  const views = p.variants.map((v) => parts(withVariant(p, v)));
  const single = views.length ? null : parts(p);
  const slot = (part: "gallery" | "info" | "buy") =>
    single ? (
      single[part]
    ) : (
      <VariantSlot views={Object.fromEntries(p.variants.map((v, i) => [v.id, views[i]![part]]))} />
    );
  // The option chips (T-03 198:3423, M06 30:14959): between the price and the buttons.
  const selector = single ? null : (
    <VariantSelector
      groups={p.options}
      summaries={Object.fromEntries(p.variants.map((v, i) => [v.id, views[i]!.summary]))}
      outOfStockLabel={tProduct("outOfStock")}
      busyLabel={t("optionsBusy")}
      className="md:max-lg:col-start-2 md:max-lg:row-start-5"
    />
  );
  const section = (
    <section
      {...(single ? {} : { "data-variants": "" })}
      className="grid grid-cols-1 gap-3.5 md:grid-cols-[--spacing(85)_minmax(0,1fr)] md:grid-rows-[repeat(5,auto)_1fr] md:gap-x-5 md:gap-y-3 md:data-variants:grid-rows-[repeat(6,auto)_1fr] lg:grid-cols-2 lg:grid-rows-none lg:gap-10 lg:rounded-card lg:border lg:border-line-default lg:bg-surface-card lg:p-7 lg:data-variants:grid-rows-none xl:grid-cols-[--spacing(149)_minmax(0,1fr)]"
    >
      {slot("gallery")}

      <div className="contents lg:flex lg:min-w-0 lg:flex-col lg:gap-4">
        {slot("info")}
        {/* Phones (TM-03 198:11000): At a glance under the price, above the option chips. From
            tablet up it sits between the tabs and their panel (T-03 198:3479). Product-level,
            so it is outside the per-variant parts and renders once. */}
        {glance("md:hidden")}
        {selector}
        {slot("buy")}
        {/* Phones (M06 30:14923): delivery right under the buttons; from tablet up in the aside. */}
        {delivery("md:hidden")}

        {/* Phone and tablet: Key features in its own full-width card (TT-03 255:33062). */}
        {features(
          "flex flex-col gap-2 rounded-card-phone border border-line-default bg-surface-card p-4 md:max-lg:col-span-2 lg:hidden",
        )}

        {shop.installation ? (
          <p className={cx("flex items-center gap-2 text-body text-fg-secondary", below)}>
            <IconWrench size={16} className="shrink-0 text-brand-primary-text" />
            {t("installation")}
          </p>
        ) : null}

        {/* Phones: room for the 44 px hit area between the blocks above and the tab chips, and
            between the two lines the links wrap to. */}
        <div
          className={cx(
            below,
            "flex flex-wrap items-center gap-x-6 gap-y-2 max-md:gap-y-6 max-md:py-3",
          )}
        >
          {/* 198:3458: the buy box's Price Drop Alert link. */}
          {alertLink(
            "flex items-center gap-1.5 text-body font-medium text-fg-secondary",
            t("priceDropAlert"),
            true,
          )}
          {/* Add to Compare (issue 193), while the shop has compare on (issue 1426). */}
          {shop.compare ? (
            <CompareButton
              productId={p.id}
              variant="link"
              comparePrefix={href(routes.compare, locale)}
              labels={{
                toggle: tProduct("compareFor", { title: p.title }),
                text: tProduct("compareAdd"),
                full: tCompare("full", { max: String(COMPARE_MAX) }),
                added: tCompare("added"),
                view: tCompare("view"),
              }}
            />
          ) : null}
          {/* 198:3457: Add to Wishlist (issue 196), for the variant on show (switch: issue 1427). */}
          {p.variantId && shop.wishlist ? (
            <WishlistButton
              key={p.variantId}
              variantId={p.variantId}
              variant="link"
              labels={{
                save: tProduct("wishlistSaveFor", { title: p.title }),
                text: tProduct("wishlistAdd"),
                full: tProduct("wishlistFull"),
                error: tProduct("wishlistError"),
                signIn: tProduct("wishlistSignIn"),
              }}
            />
          ) : null}
          <Share
            url={localeUrl(p.path, locale, origin)}
            title={p.title}
            labels={{
              share: t("share"),
              whatsapp: t("shareWhatsapp"),
              facebook: t("shareFacebook"),
              copy: t("copyLink"),
              copied: t("linkCopied"),
              copyManually: t("copyManually"),
              newTab: t("newTab"),
              link: t("productLink"),
            }}
          />
        </div>
      </div>
    </section>
  );

  return (
    <main
      id="main"
      data-page-type="product"
      className="mx-auto flex max-w-page flex-col gap-3.5 px-gutter pt-5 pb-24 md:gap-4.5 lg:gap-6 lg:pb-10"
    >
      {jsonLd(
        breadcrumbListJsonLd(
          crumbs.map((c) => ({ name: c.label, path: c.path })),
          locale,
          origin,
        ),
      )}
      {productLd ? jsonLd(productLd) : null}
      {faqLd ? jsonLd(faqLd) : null}
      <TrackRecentView productId={p.id} />
      <TrackEvent
        name="view_item"
        params={itemsParams([
          itemFromProduct({
            id: p.id,
            title: p.titleEn,
            brand: p.brand?.name,
            categories: trail.map((c) => c.name),
            price: p.price,
          }),
        ])}
      />

      <Breadcrumb
        label={t("breadcrumb")}
        home="icon"
        // Phones and tablets (TM-03 198:10978, TT-03 255:33044): without the product's own name.
        className="max-lg:[&_li:last-child]:hidden"
        items={crumbs.map(({ label, href }) => ({ label, href }))}
      />

      {locale !== "en" && showsEnglishText(p) ? (
        <Alert variant="info">{t("englishNotice")}</Alert>
      ) : null}

      {/* Three layouts. Phone (TM-03 198:10968): blocks stacked on the page background, 14 apart.
          Tablet (TT-03 255:32998): a 340 photo with title, price, stock and buttons beside it
          (five rows and a filler), then full-width blocks. Desktop (T-03): one card, the info
          column beside the gallery. Below desktop the info column is `contents`, so its blocks
          are placed straight on this grid. */}
      {single ? (
        section
      ) : (
        <VariantProvider
          variants={p.variants.map(({ id, options, outOfStock }) => ({ id, options, outOfStock }))}
        >
          {section}
        </VariantProvider>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_--spacing(75)]">
        <section id={specsId} aria-label={t("details")} className="min-w-0 scroll-mt-4">
          <Tabs
            variant="card"
            label={t("details")}
            afterList={glance("mt-6 max-md:hidden")}
            items={[
              { id: "specification", label: t("specification"), panel: specPanel },
              {
                id: "description",
                label: t("description"),
                panel: (
                  <div className={`${panelCard} p-3.5`}>
                    <h2 className={panelTitle}>{t("description")}</h2>
                    {p.description ? (
                      <p
                        lang={p.descriptionLang}
                        className="whitespace-pre-line text-body-lg text-fg-secondary"
                      >
                        {p.description}
                      </p>
                    ) : (
                      <p className="text-fg-secondary">{t("noDescription")}</p>
                    )}
                  </div>
                ),
              },
              ...(bulk
                ? [
                    {
                      id: "bulk-pricing",
                      label: t("bulkPricing"),
                      panel: (
                        <BulkPricing
                          table={bulk}
                          // One variant: what a unit is. Several: the variant's option values.
                          rowLabel={(id) =>
                            Object.values(p.variants.find((v) => v.id === id)?.options ?? {}).join(
                              " / ",
                            ) || (p.perMetre ? tProduct("perMetre") : t("bulkEach"))
                          }
                          labels={{
                            title: t("bulkTitle"),
                            note: t("bulkNote"),
                            quantity: p.perMetre ? t("bulkMetres") : t("quantity"),
                          }}
                        />
                      ),
                    },
                  ]
                : []),
              {
                id: "warranty",
                label: t("warranty"),
                panel: (
                  <div className={`${panelCard} p-3.5`}>
                    <h2 className={panelTitle}>{t("warranty")}</h2>
                    {p.content.warrantyText ? (
                      <div className="flex flex-col gap-2 text-body-lg text-fg-secondary">
                        {warrantyText ? <p>{warrantyText}</p> : null}
                        {/* The terms in words (issue 303), printed as text. */}
                        <p lang={p.content.warrantyTextLang} className="whitespace-pre-line">
                          {p.content.warrantyText}
                        </p>
                      </div>
                    ) : (
                      <p className="text-body-lg text-fg-secondary">
                        {warrantyText ?? t("warrantyAsk")}
                      </p>
                    )}
                  </div>
                ),
              },
              // Reviews and questions (issue 903; T-03 198:3675, 198:3758), each while the shop
              // has it on (Theme & layout, issues 1428, 1429).
              ...(shop.reviews
                ? [
                    {
                      id: REVIEWS_TAB,
                      label: reviews.summary.count
                        ? tReviews("tabReviews", { n: formatNumber(reviews.summary.count) })
                        : tReviews("tabReviewsNone"),
                      panel: (
                        <ReviewsPanel
                          productId={p.id}
                          reviews={reviews}
                          store={shopName}
                          locale={locale}
                          messages={messages}
                        />
                      ),
                    },
                  ]
                : []),
              ...(shop.qna
                ? [
                    {
                      id: QUESTIONS_TAB,
                      label: questions.count
                        ? tReviews("tabQuestions", { n: formatNumber(questions.count) })
                        : tReviews("tabQuestionsNone"),
                      panel: (
                        <QuestionsPanel
                          productId={p.id}
                          questions={questions}
                          store={shopName}
                          locale={locale}
                          messages={messages}
                        />
                      ),
                    },
                  ]
                : []),
            ]}
          />
          {hasOurTake(content, compareLinks.length) ? (
            <OurTake
              className="mt-3.5 md:mt-6"
              content={content}
              warranty={warrantyText}
              compare={compareLinks}
              labels={{
                title: t("ourTake"),
                pros: t("pros"),
                cons: t("cons"),
                bestFor: t("bestFor"),
                inBox: t("inBox"),
                warranty: t("warranty"),
                summaryBn: t("summaryBn"),
                compareWith: t("compareWith"),
                reviewed: content.reviewedBy
                  ? content.reviewedAt
                    ? t("reviewedByDated", {
                        name: content.reviewedBy,
                        date: reviewedDate(content.reviewedAt, locale),
                      })
                    : t("reviewedBy", { name: content.reviewedBy })
                  : null,
              }}
            />
          ) : null}
          {enoughHistory(history) ? (
            <PriceHistory
              className="mt-3.5 md:mt-6"
              points={history}
              now={Date.now()}
              locale={locale}
              labels={{
                title: t("priceHistory"),
                days: {
                  30: t("historyDays", { days: "30" }),
                  90: t("historyDays", { days: "90" }),
                  180: t("historyDays", { days: "180" }),
                },
                range: t("historyRange"),
                summary: t("historySummary", {
                  price: "{price}",
                  date: "{date}",
                  today: "{today}",
                }),
                changes: t("historyChanges"),
                date: t("historyDate"),
                price: t("historyPrice"),
              }}
            >
              {priceAlert}
            </PriceHistory>
          ) : priceAlert ? (
            // No chart yet: the alert row in a card of its own.
            <div className="mt-3.5 rounded-card-phone border border-line-default bg-surface-card p-3.5 md:mt-6 md:rounded-2xl md:p-7">
              {priceAlert}
            </div>
          ) : null}
          <ProductFaq className="mt-3.5 md:mt-6" entries={faq} locale={locale} />
        </section>

        <aside className="flex flex-col gap-4">
          {delivery("max-md:hidden")}
          {warrantyText ? <WarrantyCard text={warrantyText} /> : null}
          {help ? (
            <HelpCard
              title={t("helpTitle")}
              text={
                // The number stays on one line: it would break at its hyphen on phones.
                help.hotline
                  ? t.rich(help.chat ? "helpTextCallOrChat" : "helpText", {
                      phone: help.hotline,
                      nb: (chunks) => <span className="whitespace-nowrap">{chunks}</span>,
                    })
                  : t("helpTextChat")
              }
              {...(help.chat
                ? {
                    chat: {
                      href: help.chat,
                      label: t("chatNow"),
                      hint: `${t("shareWhatsapp")}, ${t("newTab")}`,
                    },
                  }
                : help.hotline
                  ? { call: { hotline: help.hotline, label: t("callUs") } }
                  : {})}
              {...(hasShowroomInfo(business, locale)
                ? { showroom: { href: href(routes.stores, locale), label: t("visitShowroom") } }
                : {})}
            />
          ) : null}
          {bundleOwn && bundle.some((i) => !i.outOfStock) ? (
            <NextIntlClientProvider messages={{ cart: messages.cart }}>
              <BoughtTogether
                own={bundleOwn}
                items={bundle}
                labels={{
                  title: t("boughtTogether"),
                  total: t("bundleTotal"),
                  addAll: Array.from({ length: bundle.length + 2 }, (_, n) =>
                    n < 2 ? t("addToCart") : t("addAllToCart", { n: String(n) }),
                  ),
                  perMetre: tProduct("perMetre"),
                  outOfStock: tProduct("outOfStock"),
                  added: t("added"),
                  skipped: Array.from({ length: bundle.length + 2 }, (_, n) =>
                    t("bundleSkipped", { count: n, n: String(n) }),
                  ),
                  error: t("addError"),
                }}
              />
            </NextIntlClientProvider>
          ) : null}
          <SimilarSideList
            title={t("similarMore")}
            products={more}
            hrefOf={(path) => href(path, locale)}
            perMetre={tProduct("perMetre")}
            compare={
              shop.compare
                ? {
                    prefix: href(routes.compare, locale),
                    toggle: (title) => tProduct("compareFor", { title }),
                    labels: {
                      text: tProduct("comparePlus"),
                      full: tCompare("full", { max: String(COMPARE_MAX) }),
                      added: tCompare("added"),
                      view: tCompare("view"),
                    },
                  }
                : undefined
            }
            className="max-lg:hidden"
          />
        </aside>
      </div>

      {similar.length ? (
        // Named directly: the two headings below are shown one per width.
        <section aria-label={t("related")} className="flex flex-col gap-3.5 md:gap-4">
          {/* T-03 198:3883: the title block is 56 high, "View all" centred beside it. The list is
              the in-stock products of the same category, and the subtitle says just that. */}
          <SectionTitle
            title={t("related")}
            subtitle={t("relatedSubtitle")}
            {...(category
              ? { link: { href: href(category.path, locale), label: t("viewAll") } }
              : {})}
            className="max-md:hidden md:items-center"
          />
          <ProductGrid products={similar} locale={locale} t={tProduct} className="max-md:hidden" />

          {/* Phones (TM-03 198:11059): a short title and a row of small cards to swipe. */}
          <h2 className="text-h3 leading-5.5 font-bold text-fg-primary md:hidden">
            {t("similar")}
          </h2>
          <NextIntlClientProvider messages={{ cart: messages.cart }}>
            <ul
              data-testid="similar-row"
              className="-mx-gutter flex gap-3 overflow-x-auto px-gutter md:hidden"
            >
              {similar.map((s) => (
                <li
                  key={s.id}
                  data-stock={s.stock}
                  className="flex w-42.75 shrink-0 flex-col gap-1.5 rounded-card-phone border border-line-default bg-surface-card p-2.5"
                >
                  {/* One link for the photo and the name; the button below is its own target. */}
                  <a
                    href={href(s.path, locale)}
                    className="flex flex-col gap-1.5 rounded-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
                  >
                    <span className="h-27.5 overflow-hidden rounded-lg">
                      {s.image ? (
                        <Image
                          src={s.image}
                          alt=""
                          width={298}
                          height={220}
                          sizes="149px"
                          unoptimized={s.image.endsWith(".svg")}
                          className="size-full object-contain"
                        />
                      ) : (
                        <NoPhoto label={tProduct("noPhoto")} />
                      )}
                    </span>
                    <h3
                      lang="en"
                      className="truncate text-body-sm leading-4 font-semibold text-fg-primary"
                    >
                      {s.title}
                    </h3>
                  </a>
                  <p className="text-price-sm text-brand-accent-text tabular-nums">
                    {s.price !== null ? formatPrice(s.price) : tProduct("callForPrice")}
                  </p>
                  {s.price === null ? null : s.hasOptions ? (
                    <ButtonLink
                      href={href(s.path, locale)}
                      block
                      aria-label={tProduct("chooseOptionsFor", { title: s.title })}
                    >
                      {tProduct("chooseOptions")}
                    </ButtonLink>
                  ) : (
                    <CardAdd
                      productId={s.id}
                      variantId={s.variantId}
                      quantity={s.minQuantity}
                      label={tProduct("addToCart")}
                      shortLabel={tProduct("add")}
                      ariaLabel={tProduct("addToCartFor", { title: s.title })}
                      errorLabel={tProduct("addError")}
                      stockLabel={tCart("stock")}
                      // 44 px high here, not the 40 drawn: see CardAdd.
                      tall
                    />
                  )}
                </li>
              ))}
            </ul>
          </NextIntlClientProvider>
        </section>
      ) : null}
      {/* Floating chat (issue 1071): the same prefilled message as the help card (name and URL). */}
      <WhatsAppFloat
        phone={business?.whatsapp}
        label={t("whatsappFloatLabel")}
        text={helpMessage}
      />
    </main>
  );
}
