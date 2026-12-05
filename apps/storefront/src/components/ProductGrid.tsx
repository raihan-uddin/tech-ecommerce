import { ButtonLink, cx, ProductCard, type CompareAtProps } from "@technova/ui";
import { IconCamera } from "@technova/ui/icons";
import { NextIntlClientProvider, type AbstractIntlMessages, type Locale } from "next-intl";
import { getMessages, type getTranslations } from "next-intl/server";
import Image from "next/image";
import { href } from "../lib/catalog/categories.ts";
import type { CardProduct } from "../lib/catalog/products.ts";
import { CardAdd } from "./listing/CardAdd.tsx";
import { QuickView } from "./listing/QuickView.tsx";

export type ProductT = Awaited<ReturnType<typeof getTranslations<"product">>>;

// 5 columns of 232 px on desktop (T-01 / T-02), up to 280 px when the content grows to 1440 on wide
// screens (issue 870), 2 on phones (M01 / M03).
const SIZES =
  "(min-width: 105rem) 280px, (min-width: 80rem) 232px, (min-width: 64rem) 22vw, (min-width: 48rem) 30vw, 46vw";

/** Placeholder for products without a photo (`needs_photo`); the page is noindex for them. */
export function NoPhoto({ label }: { label: string }) {
  return (
    <span className="flex size-full flex-col items-center justify-center gap-2 bg-surface-page text-fg-muted">
      <IconCamera size={24} />
      <span className="text-caption">{label}</span>
    </span>
  );
}

function ProductItem({
  p,
  locale,
  t,
  priority,
  headingLevel,
  quickView,
  list,
}: {
  p: CardProduct;
  locale: Locale;
  t: ProductT;
  priority: boolean;
  headingLevel: 2 | 3;
  quickView: boolean;
  list: "row" | "row-desktop" | false;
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
  const discount =
    p.price !== null && p.compareAt
      ? t("discount", { percent: Math.round((1 - p.price / p.compareAt) * 100) })
      : undefined;
  const compare: CompareAtProps = p.compareAt
    ? { compareAt: p.compareAt, compareAtLabel: t("previousPrice") }
    : {};
  return (
    <ProductCard
      href={href(p.path, locale)}
      // Product text stays English on /bn at launch (HANDOFF §2).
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
      {...(p.stock ? { stock: p.stock, stockLabel } : {})}
      headingLevel={headingLevel}
      {...(list ? { layout: list } : {})}
      {...(canAdd
        ? {
            action: (
              <CardAdd
                productId={p.id}
                variantId={p.variantId}
                label={t("addToCart")}
                shortLabel={t("add")}
                ariaLabel={t("addToCartFor", { title: p.title })}
                errorLabel={t("addError")}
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
                  className="tap-target max-md:min-h-10!"
                >
                  {t("chooseOptions")}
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
                  href: href(p.path, locale),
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
                }}
                labels={{
                  open: t("quickView"),
                  openFor: t("quickViewFor", { title: p.title }),
                  close: t("close"),
                  addToCart: t("addToCart"),
                  buyNow: t("buyNow"),
                  error: t("addError"),
                  details: t("viewDetails"),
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
 * (issue 873). Out-of-stock cards have no discount badge (ProductCard rule) and no button;
 * call-for-price cards show the label and no button.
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
  className,
}: {
  products: readonly CardProduct[];
  locale: Locale;
  t: ProductT;
  /** First N images load eagerly (above the fold on the page that uses the grid). */
  priorityCount?: number;
  headingLevel?: 2 | 3;
  /** Columns from lg up: 5 full width (T-01), 3 next to the filter sidebar (T-02 198:2013). */
  columns?: 3 | 5;
  /**
   * `list` (the toolbar's toggle, 198:2026; phones 198:10833): one product per row on phones
   * and from lg up; tablets, which have no toggle, keep the cards. `list-desktop` (search
   * results, T-04 198:4970): rows from lg up only.
   */
  view?: "grid" | "list" | "list-desktop";
  /**
   * Listings (issue 177): a Quick view button on each card for desktop pointers. Pass the "cart"
   * messages the page already has (the cart drawer that opens after an add reads them).
   */
  quickView?: { cart: AbstractIntlMessages };
  className?: string;
}) {
  const grid = (
    <ul
      className={cx(
        "grid grid-cols-2 gap-3 md:grid-cols-3 md:gap-2.5",
        view === "list"
          ? "max-md:grid-cols-1 lg:grid-cols-1 lg:gap-4"
          : view === "list-desktop"
            ? "lg:grid-cols-1 lg:gap-4"
            : columns === 5
              ? "lg:grid-cols-4 xl:grid-cols-5"
              : "lg:grid-cols-3 lg:gap-3",
        className,
      )}
      data-testid="product-grid"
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
          />
        </li>
      ))}
    </ul>
  );
  // The cards' Add to Cart opens the cart drawer, which reads the "cart" messages.
  const messages = quickView ?? {
    cart: (await getMessages({ locale })).cart as AbstractIntlMessages,
  };
  return <NextIntlClientProvider messages={messages}>{grid}</NextIntlClientProvider>;
}
