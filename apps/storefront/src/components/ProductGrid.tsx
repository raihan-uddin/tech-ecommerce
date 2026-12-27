import { Badge, ButtonLink, cx, formatPrice, ProductCard, type CompareAtProps } from "@technova/ui";
import { IconPhone } from "@technova/ui/icons";
import type { Locale } from "next-intl";
import { getTranslations } from "next-intl/server";
import Image from "next/image";
import { href } from "../lib/catalog/categories.ts";
import type { CardProduct } from "../lib/catalog/products.ts";
import { getSuccessorPaths } from "../lib/data/products.ts";
import { getBusinessSettings, getStorefrontSettings } from "../lib/data/settings.ts";
import { demandFlags } from "../lib/demand.ts";
import { themeFlags } from "../lib/theme-preview.ts";
import type { WishlistItem } from "../lib/account.ts";
import { priceDropAmount } from "../lib/wishlist.ts";
import { CardAdd } from "./listing/CardAdd.tsx";
import { QuickViewLazy as QuickView } from "./listing/QuickViewLazy.tsx";
import { WishlistButton } from "./wishlist/WishlistButton.tsx";
import { PriceDropSwitch } from "./wishlist/PriceDropSwitch.tsx";
import { CompareButton } from "./compare/CompareButton.tsx";
import { COMPARE_MAX } from "../lib/compare.ts";
import { routes } from "../lib/routes.ts";
import { itemFromCard, viewItemListParams, type GaItem, type GaList } from "../lib/analytics.ts";
import { ListTracker } from "./analytics/TrackEvent.tsx";
import { NoPhoto } from "./product/NoPhoto.tsx";
import { ExpectedDate } from "./stock/ExpectedDate.tsx";
import { expectedDay, isExpected } from "../lib/catalog/expected-date.ts";

export type ProductT = Awaited<ReturnType<typeof getTranslations<"product">>>;

// 5 columns of 232 px on desktop (T-01 / T-02), up to 280 px when the content grows to 1440 on wide
// screens (issue 870), 2 on phones (M01 / M03).
const SIZES =
  "(min-width: 105rem) 280px, (min-width: 80rem) 232px, (min-width: 64rem) 22vw, (min-width: 48rem) 30vw, 46vw";

function ProductItem({
  p,
  locale,
  t,
  priority,
  headingLevel,
  quickView,
  list,
  notify,
  hotline,
  saved,
  noStockLabel,
  compareLabels,
  features,
  successor,
}: {
  p: CardProduct;
  locale: Locale;
  t: ProductT;
  priority: boolean;
  headingLevel: 2 | 3;
  quickView: boolean;
  list: "row" | "row-desktop" | false;
  /** The shop offers Notify me (admin demand switch). */
  notify: boolean;
  /** The hotline from admin settings; none = no call button. */
  hotline: string | undefined;
  /** On the wishlist page: this product's saved item. */
  saved: WishlistItem | undefined;
  /** Shown when a card is refused for stock. */
  noStockLabel: string;
  /** The compare button's messages (toast). */
  compareLabels: { full: string; added: string; view: string };
  /** Theme & layout switches (issues 1426, 1427): the compare button and the heart. */
  features: { compare: boolean; wishlist: boolean };
  /** A discontinued product's published successor ("/{handle}"), if any (issue 179). */
  successor: string | undefined;
}) {
  const stockLabel =
    p.stock === "out_of_stock"
      ? t("outOfStock")
      : p.stock === "low_stock"
        ? p.quantity !== undefined
          ? t("lowStock", { count: p.quantity })
          : t("lowStockShort")
        : p.warranty
          ? t("inStockWarranty")
          : t("inStock");
  // What Medusa would refuse is not offered: call for price and out of stock. A product with
  // several variants gets a link to its page instead: a variant is never chosen for the shopper.
  const buyable = p.price !== null && p.stock !== "out_of_stock";
  const canAdd = buyable && !p.hasOptions;
  // A discontinued model that is sold out (S-01 235:9416, issue 179): a grey "Discontinued" line
  // instead of "Out of stock", and the newer model as its button when the shop set a published
  // successor. Stock it still has sells as usual, call for price included (review of #1318).
  const retired = !!p.discontinued && p.stock === "out_of_stock";
  // The product page offers Notify me for the same products: switched on, and not a discontinued
  // model (issue 314). The link opens its form there (`#notify`, OutOfStockPanel).
  const canNotify = p.stock === "out_of_stock" && notify && !p.discontinued;
  const discount =
    p.price !== null && p.compareAt
      ? t("discount", { percent: Math.round((1 - p.price / p.compareAt) * 100) })
      : undefined;
  const compare: CompareAtProps = p.compareAt
    ? { compareAt: p.compareAt, compareAtLabel: t("previousPrice") }
    : {};
  // The heart (issue 196): the product's one variant, or on the wishlist page the saved one.
  const heartVariant = saved?.variant_id ?? p.variantId;
  // On the wishlist page the heart is beside the button on phones too, and the cards are narrower
  // than on a listing: a long label ("স্টকে এলে জানান") takes two lines there, so the heart stays
  // inside the card (issue 2141).
  const beside = saved ? "whitespace-normal! text-center" : undefined;
  const dropped = saved && !p.hasOptions ? priceDropAmount(saved.added_amount, p.price) : 0;
  return (
    <ProductCard
      href={href(p.path, locale)}
      // English on /bn too (HANDOFF §2), except search results with a Bangla name (`inLocale`).
      title={p.title}
      image={
        p.image ? (
          <Image
            src={p.image}
            alt=""
            width={404}
            height={340}
            sizes={SIZES}
            priority={priority}
            // The first cards are the phone LCP image: fetched before other images, as the hero's
            // (Next 16 `priority` only preloads; issue 1098).
            fetchPriority={priority ? "high" : undefined}
            // SVG needs no resizing (and Next only optimises raster images).
            unoptimized={p.image.endsWith(".svg")}
            className="size-full object-contain"
          />
        ) : (
          <NoPhoto label={t("noPhoto")} />
        )
      }
      specs={p.specs}
      price={p.price}
      priceOnRequestLabel={t("callForPrice")}
      {...(p.perMetre ? { priceUnit: t("perMetre") } : {})}
      {...compare}
      {...(discount ? { discountLabel: discount } : {})}
      // Unknown stock (no stock_state): the card shows no stock line.
      {...(retired
        ? {
            stock: p.stock ?? "out_of_stock",
            stockLabel: successor ? t("cardDiscontinuedNewer") : t("cardDiscontinued"),
            stockMuted: true,
          }
        : p.stock
          ? {
              stock: p.stock,
              // "Out of stock · Expected around 5 January" (issue 319) while the date stands.
              stockLabel:
                p.expectedDate && isExpected(p.expectedDate) ? (
                  <span>
                    {stockLabel}
                    <ExpectedDate date={p.expectedDate}>
                      {" · "}
                      {t("expectedAround", { date: expectedDay(p.expectedDate, locale) })}
                    </ExpectedDate>
                  </span>
                ) : (
                  stockLabel
                ),
            }
          : {})}
      headingLevel={headingLevel}
      {...(list ? { layout: list } : {})}
      {...(dropped
        ? {
            badges: (
              // M21 136:691: a green "↓ ৳2,000 since added" (the success colours of `new`).
              <Badge variant="new" data-testid="price-drop">
                {t("wishlistPriceDrop", { amount: formatPrice(dropped) })}
              </Badge>
            ),
          }
        : {})}
      {...(saved && !saved.guest && notify && p.price !== null
        ? {
            // The wishlist's price-drop switch (issue 196): a price alert below today's price.
            note: (
              <PriceDropSwitch
                variantId={saved.variant_id}
                initial={!!saved.price_alert}
                locale={locale}
                labels={{
                  label: t("wishlistPriceAlert"),
                  email: t("wishlistPriceAlertEmail"),
                  error: t("wishlistError"),
                }}
              />
            ),
          }
        : {})}
      // Compare (issue 193) and the heart: from tablets up on listing cards (phone cards have no
      // secondary buttons, M01); the heart also on phones on the wishlist page.
      secondaryActions={
        features.compare || (heartVariant && features.wishlist) ? (
          <>
            {features.compare ? (
              <CompareButton
                productId={p.id}
                comparePrefix={href(routes.compare, locale)}
                labels={{
                  toggle: t("compareFor", { title: p.title }),
                  tooltip: t("compareShort"),
                  full: compareLabels.full,
                  added: compareLabels.added,
                  view: compareLabels.view,
                }}
                className="max-md:hidden"
              />
            ) : null}
            {heartVariant && features.wishlist ? (
              <WishlistButton
                variantId={heartVariant}
                labels={{
                  save: t("wishlistSaveFor", { title: p.title }),
                  full: t("wishlistFull"),
                  error: t("wishlistError"),
                  signIn: t("wishlistSignIn"),
                }}
                onWishlistPage={!!saved}
                className={saved ? undefined : "max-md:hidden"}
              />
            ) : null}
          </>
        ) : undefined
      }
      {...(retired
        ? successor
          ? {
              action: (
                <ButtonLink
                  href={href(successor, locale)}
                  variant="secondary"
                  block
                  aria-label={t("cardSeeNewerFor", { title: p.title })}
                  data-testid="card-see-newer"
                  // 40 px with its border, as Notify me.
                  className={cx("tap-target py-2.25! max-md:min-h-10!", beside)}
                >
                  {t("cardSeeNewer")}
                </ButtonLink>
              ),
            }
          : {}
        : canAdd
          ? {
              action: (
                <CardAdd
                  productId={p.id}
                  variantId={p.variantId}
                  quantity={p.minQuantity}
                  label={t("addToCart")}
                  shortLabel={t("add")}
                  ariaLabel={t("addToCartFor", { title: p.title })}
                  errorLabel={t("addError")}
                  stockLabel={noStockLabel}
                />
              ),
            }
          : buyable
            ? {
                action: (
                  <ButtonLink
                    href={href(p.path, locale)}
                    block
                    aria-label={t("chooseOptionsFor", { title: p.title })}
                    className={cx("tap-target max-md:min-h-10!", beside)}
                  >
                    {t("chooseOptions")}
                  </ButtonLink>
                ),
              }
            : canNotify
              ? {
                  action: (
                    <ButtonLink
                      href={`${href(p.path, locale)}#notify`}
                      variant="secondary"
                      block
                      aria-label={t("notifyMeFor", { title: p.title })}
                      // 40 px with its border, as Add to Cart (Figma draws the border inside).
                      className={cx("tap-target py-2.25! max-md:min-h-10!", beside)}
                    >
                      {t("notifyMe")}
                    </ButtonLink>
                  ),
                }
              : p.price === null && hotline
                ? {
                    action: (
                      <ButtonLink
                        href={`tel:${hotline.replace(/[^\d+]/g, "")}`}
                        variant="secondary"
                        block
                        icon={<IconPhone size={16} />}
                        aria-label={t("callNowFor", { title: p.title })}
                        className={cx("tap-target py-2.25! max-md:min-h-10!", beside)}
                      >
                        {t("callNow")}
                      </ButtonLink>
                    ),
                  }
                : {})}
      {...(quickView
        ? {
            hoverAction: (
              <QuickView
                locale={locale}
                product={{
                  title: p.title,
                  titleLang: p.titleEn ? "bn" : "en",
                  href: href(p.path, locale),
                  handle: p.path.slice(1),
                  image: p.image ? (
                    <Image
                      src={p.image}
                      alt=""
                      width={808}
                      height={680}
                      sizes="(min-width: 48rem) 368px, 90vw"
                      unoptimized={p.image.endsWith(".svg")}
                      className="size-full object-contain"
                    />
                  ) : (
                    <NoPhoto label={t("noPhoto")} />
                  ),
                  price: p.price,
                  priceOnRequest: t("callForPrice"),
                  ...(p.perMetre ? { priceUnit: t("perMetre") } : {}),
                  ...(p.compareAt && p.stock !== "out_of_stock"
                    ? { compareAt: { amount: p.compareAt, label: t("previousPrice") } }
                    : {}),
                  ...(p.stock ? { stock: { state: p.stock, label: stockLabel } } : {}),
                  specs: p.specs,
                  // The backend refuses anything else; the modal just does not offer it.
                  ...(p.price !== null && p.variantId && p.stock !== "out_of_stock"
                    ? { variantId: p.variantId }
                    : {}),
                  ...(p.quantity !== undefined ? { max: p.quantity } : {}),
                  ...(p.minQuantity ? { min: p.minQuantity } : {}),
                  ...(p.quantityStep ? { step: p.quantityStep } : {}),
                  ...(buyable && p.hasOptions ? { hasOptions: true } : {}),
                }}
                labels={{
                  open: t("quickView"),
                  openFor: t("quickViewFor", { title: p.title }),
                  close: t("close"),
                  addToCart: t("addToCart"),
                  buyNow: t("buyNow"),
                  error: t("addError"),
                  stock: noStockLabel,
                  details: t("viewDetails"),
                  quantity: t("quantity"),
                  decrease: t("decrease"),
                  increase: t("increase"),
                  photos: t("photos"),
                  showPhoto: t("showPhoto", { n: "{n}" }),
                  chooseOptions: t("chooseOptions"),
                  sku: t("quickViewSku", { sku: "{sku}" }),
                }}
              />
            ),
          }
        : {})}
    />
  );
}

/**
 * Product card grid (T-01 Featured, T-02 listing). Every card that can be bought has Add to Cart
 * (issue 873). Out-of-stock cards have no discount badge (ProductCard rule) and a Notify me link
 * to the product page's form; call-for-price cards show the label and a call link to the hotline
 * (S-01 235:9416, issue 1015). Notify me switched off, or no hotline: no button.
 */
export async function ProductGrid({
  products,
  locale,
  t,
  priorityCount = 0,
  headingLevel = 3,
  columns = 5,
  view = "grid",
  quickView,
  wishlist,
  gaList,
  className,
}: {
  products: readonly CardProduct[];
  locale: Locale;
  t: ProductT;
  /** First N images load eagerly (above the fold on the page that uses the grid). */
  priorityCount?: number;
  headingLevel?: 2 | 3;
  /**
   * Columns from lg up: 5 full width (T-01), 3 next to the filter sidebar (T-02 198:2013), 4 next
   * to the account menu (F-29 252:51821).
   */
  columns?: 3 | 4 | 5;
  /**
   * `list` (the toolbar's toggle, 198:2026; phones 198:10833): one product per row on phones
   * and from lg up; tablets, which have no toggle, keep the cards. `list-desktop` (search
   * results, T-04 198:4970): rows from lg up only.
   */
  view?: "grid" | "list" | "list-desktop";
  /** Listings (issue 177): a Quick view button on each card for desktop pointers. */
  quickView?: boolean;
  /** The wishlist page (issue 196): the saved item per product id (price drop badge, heart). */
  wishlist?: ReadonlyMap<string, WishlistItem>;
  /** GA4 list (issue 552): view_item_list when shown, select_item when a card is opened. */
  gaList?: GaList;
  className?: string;
}) {
  const [business, storefront] = await Promise.all([
    getBusinessSettings(),
    getStorefrontSettings(),
  ]);
  const { notify } = demandFlags(storefront?.demand);
  const { compare, wishlist: hearts } = await themeFlags();
  // Discontinued cards that can no longer be bought link to the newer model (issue 179). Without
  // the backend the cards just say "Discontinued".
  const retiredIds = products
    .filter((p) => p.discontinued && p.stock === "out_of_stock")
    .map((p) => p.id);
  const successors = await getSuccessorPaths(retiredIds).catch(() => new Map<string, string>());
  const tCompare = await getTranslations({ locale, namespace: "compare" });
  const tCart = await getTranslations({ locale, namespace: "cart" });
  const compareLabels = {
    full: tCompare("full", { max: String(COMPARE_MAX) }),
    added: tCompare("added"),
    view: tCompare("view"),
  };
  const grid = (
    <ul
      className={cx(
        "grid gap-3",
        view === "list"
          ? "grid-cols-1 lg:gap-4"
          : view === "list-desktop"
            ? "grid-cols-2 md:grid-cols-3 md:gap-2.5 lg:grid-cols-1 lg:gap-4"
            : columns === 5
              ? "grid-cols-2 md:grid-cols-3 md:gap-2.5 lg:grid-cols-4 xl:grid-cols-5"
              : columns === 4
                ? "grid-cols-2 md:grid-cols-3 md:gap-2.5 lg:grid-cols-3 lg:gap-3 xl:grid-cols-4"
                : "grid-cols-2 md:grid-cols-3 md:gap-2.5 lg:grid-cols-3 lg:gap-3",
        className,
      )}
      data-testid="product-grid"
      data-ga-list={gaList?.id}
    >
      {products.map((p, i) => (
        <li key={p.id} data-stock={p.stock}>
          <ProductItem
            p={p}
            locale={locale}
            t={t}
            priority={i < priorityCount}
            headingLevel={headingLevel}
            quickView={!!quickView}
            list={view === "list" ? "row" : view === "list-desktop" ? "row-desktop" : false}
            notify={notify}
            hotline={business?.hotline}
            saved={wishlist?.get(p.id)}
            noStockLabel={tCart("stock")}
            compareLabels={compareLabels}
            features={{ compare, wishlist: hearts }}
            successor={successors.get(p.id)}
          />
        </li>
      ))}
    </ul>
  );
  const tracker = gaList ? (
    <ListTracker
      list={gaList}
      params={viewItemListParams(products, gaList)}
      items={Object.fromEntries(
        products.map((p, i): [string, GaItem] => [p.path, itemFromCard(p, gaList, i)]),
      )}
    />
  ) : null;
  // No messages here: the cards take their labels as props, and the cart drawer an add opens is
  // the layout's, with its own. Sending the "cart" texts with every grid cost each page with
  // product cards 4 KB of HTML (7 KB in Bangla) nothing read (issue 1098).
  return (
    <>
      {grid}
      {tracker}
    </>
  );
}
