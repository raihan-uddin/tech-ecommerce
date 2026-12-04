import {
  Alert,
  Breadcrumb,
  ButtonLink,
  EmptyState,
  formatPrice,
  formatShortDate,
  OrderSummary,
} from "@technova/ui";
import { IconCart, IconCheck, IconChevronLeft, IconLock } from "@technova/ui/icons";
import type { Metadata } from "next";
import type { Locale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import {
  CartLineControls,
  CartLineRemove,
  ClearCartButton,
  WishlistStubButton,
} from "../../../components/cart/CartLineControls.tsx";
import { CheckoutLink } from "../../../components/cart/CartPending.tsx";
import { CartSummarySync } from "../../../components/cart/CartSummarySync.tsx";
import { CartThumb } from "../../../components/cart/CartThumb.tsx";
import { CheckoutSteps } from "../../../components/cart/CheckoutSteps.tsx";
import { getCart } from "../../../lib/cart.ts";
import { FREE_DELIVERY_THRESHOLD, lineStockIssue, toCartView } from "../../../lib/cart-view.ts";
import { href } from "../../../lib/catalog/categories.ts";
import { getStockStates } from "../../../lib/data/products.ts";
import { getStorefrontSettings } from "../../../lib/data/settings.ts";
import { routes } from "../../../lib/routes.ts";
import { vatNote } from "../../../lib/vat.ts";

// Cart page /cart (#201, #202, #908; T-06 198:6717, M07 30:15012, empty F-17 252:45417 / M36 138:2004).
// Per-shopper, so rendered on every request and never indexed.

const ESTIMATED_DELIVERY_DAYS = 2;

type Props = PageProps<"/[locale]/cart">;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale: locale as Locale, namespace: "cart" });
  return { title: t("title"), robots: { index: false, follow: false } };
}

export default async function CartPage({ params }: Props) {
  const locale = (await params).locale as Locale;
  setRequestLocale(locale);
  const [t, tCommon, tCategory, raw, storefront] = await Promise.all([
    getTranslations({ locale, namespace: "cart" }),
    getTranslations({ locale, namespace: "common" }),
    getTranslations({ locale, namespace: "category" }),
    getCart(),
    getStorefrontSettings(),
  ]);
  const vat = vatNote(storefront?.tax);
  const cart = raw ? toCartView(raw) : null;

  const breadcrumb = (
    <Breadcrumb
      label={tCategory("breadcrumb")}
      items={[{ label: tCommon("home"), href: href("/", locale) }, { label: t("title") }]}
    />
  );

  if (!cart?.items.length) {
    return (
      <main id="main" className="mx-auto flex max-w-page flex-col gap-6 px-gutter py-5">
        <CartSummarySync count={0} subtotal={0} />
        {breadcrumb}
        <EmptyState
          className="rounded-card border border-line-default bg-surface-card"
          headingLevel={1}
          icon={<IconCart size={24} />}
          title={t("emptyTitle")}
          description={t("emptyText")}
          action={<ButtonLink href={href("/", locale)}>{t("startShopping")}</ButtonLink>}
        />
      </main>
    );
  }

  const checkoutHref = href(routes.checkout, locale);
  // Lines that can no longer be ordered as they are (sold out or fewer left, e.g. after a failed
  // checkout): each says why, and Checkout waits until the shopper fixes them (issue 800).
  const stock = await getStockStates([...new Set(cart.items.map((i) => i.productId))]);
  const issues = new Map(
    cart.items.map((i) => [i.id, lineStockIssue(i.quantity, stock.get(i.productId))]),
  );
  const blocked = cart.items.some((i) => issues.get(i.id));
  const deliveryDate = formatShortDate(
    Date.now() + ESTIMATED_DELIVERY_DAYS * 24 * 60 * 60 * 1000,
    locale,
  );
  const freeDelivery = cart.subtotal >= FREE_DELIVERY_THRESHOLD;
  // T-06 table columns at 1440: 270 / 130 / 130 / 120 / 40 with 16 px gaps inside 796 px card.
  const tableGrid =
    "md:grid-cols-[1fr_--spacing(24)_--spacing(28)_--spacing(22)_--spacing(8)] xl:grid-cols-[minmax(--spacing(67.5),1fr)_--spacing(32.5)_--spacing(32.5)_--spacing(30)_--spacing(10)]";

  return (
    <main
      id="main"
      className="mx-auto flex max-w-page flex-col gap-6 px-gutter py-5 pb-24 lg:pb-12"
    >
      <CartSummarySync count={cart.count} subtotal={cart.subtotal} />
      {breadcrumb}
      <h1 className="sr-only">{t("heading")}</h1>
      <CheckoutSteps
        label={t("steps")}
        steps={[t("stepCart"), t("stepCheckout"), t("stepPayment"), t("stepDone")]}
        current={0}
      />

      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[1fr_--spacing(88)] xl:grid-cols-[1fr_--spacing(95)]">
        <section aria-label={t("heading")} className="flex flex-col gap-4">
          {blocked ? <Alert variant="error">{t("blocked")}</Alert> : null}
          <div className="overflow-hidden rounded-card border border-line-default bg-surface-card">
            <div
              aria-hidden
              className={`hidden h-10 items-center gap-4 border-b border-line-default bg-surface-page px-5 text-caption font-semibold text-fg-secondary md:grid ${tableGrid}`}
            >
              <span>{t("product")}</span>
              <span>{t("unitPrice")}</span>
              <span>{t("quantity")}</span>
              <span>{t("total")}</span>
              <span />
            </div>
            <ul className="divide-y divide-line-default">
              {cart.items.map((i) => {
                const issue = issues.get(i.id);
                return (
                  <li
                    key={i.id}
                    data-testid="cart-line"
                    className={`grid grid-cols-[auto_1fr] gap-x-3 gap-y-2 p-4 md:items-center md:gap-4 md:px-5 md:py-4 ${tableGrid}`}
                  >
                    <div className="col-span-2 flex items-center gap-3 md:col-span-1">
                      <CartThumb src={i.thumbnail} size={80} className="max-md:size-16" />
                      <div className="flex min-w-0 flex-1 flex-col gap-1">
                        {i.handle ? (
                          <a
                            href={href(`/${i.handle}`, locale)}
                            className="line-clamp-4 text-body font-semibold text-fg-primary hover:text-brand-primary-text focus-visible:outline-2 focus-visible:outline-focus-ring max-lg:flex max-lg:min-h-11 max-lg:items-center"
                          >
                            {i.title}
                          </a>
                        ) : (
                          <span className="line-clamp-4 text-body font-semibold text-fg-primary">
                            {i.title}
                          </span>
                        )}
                        {i.variantTitle ? (
                          <span className="text-caption text-fg-muted">{i.variantTitle}</span>
                        ) : null}
                        <div className="hidden flex-col items-start gap-3 pt-0.5 md:flex">
                          <WishlistStubButton
                            label={t("moveToWishlist")}
                            savedLabel={t("savedToWishlist")}
                          />
                          <CartLineRemove lineId={i.id} variant="link" label={t("remove")} />
                        </div>
                        {issue ? (
                          <span
                            data-testid="line-stock"
                            className="text-caption font-semibold text-status-danger-text"
                          >
                            {issue.kind === "out"
                              ? t("lineOut")
                              : t("lineShort", { count: issue.left })}
                          </span>
                        ) : (
                          <span className="hidden items-start gap-1 text-caption text-status-success-text md:inline-flex">
                            <IconCheck size={12} className="mt-0.5 shrink-0" />
                            <span>{t("inStockDelivery", { date: deliveryDate })}</span>
                          </span>
                        )}
                        <span className="text-body font-semibold text-brand-accent-text tabular-nums md:hidden">
                          {formatPrice(i.unitPrice)}
                        </span>
                      </div>
                    </div>
                    <span className="hidden text-left text-body font-semibold tabular-nums text-fg-primary md:block">
                      {formatPrice(i.unitPrice)}
                    </span>
                    <div className="col-span-1 flex items-center md:col-span-1">
                      <CartLineControls
                        lineId={i.id}
                        quantity={i.quantity}
                        size="compact"
                        showRemove={false}
                        labels={{
                          quantity: t("quantityOf", { title: i.title }),
                          decrease: t("decrease"),
                          increase: t("increase"),
                          remove: t("removeItem", { title: i.title }),
                          error: t("error"),
                          stock: t("stock"),
                        }}
                      />
                    </div>
                    <span className="hidden text-left text-body font-semibold tabular-nums text-fg-primary md:block">
                      {formatPrice(i.total)}
                    </span>
                    <div className="col-span-1 flex items-center justify-end gap-3 md:col-span-1 md:justify-start">
                      <span className="text-body font-semibold tabular-nums text-fg-primary md:hidden">
                        {formatPrice(i.total)}
                      </span>
                      <CartLineRemove
                        lineId={i.id}
                        variant="icon"
                        label={t("removeItem", { title: i.title })}
                      />
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <ButtonLink
              href={href("/", locale)}
              variant="secondary"
              icon={<IconChevronLeft size={16} />}
            >
              {t("continue")}
            </ButtonLink>
            <div className="flex items-center gap-2.5">
              <ClearCartButton label={t("clearCart")} />
              <ButtonLink href={href(routes.contact, locale)} variant="secondary">
                {t("requestQuotation")}
              </ButtonLink>
            </div>
          </div>
        </section>

        <OrderSummary
          title={t("summary")}
          lines={[
            { label: t("subtotal", { count: cart.count, n: cart.count }), amount: cart.subtotal },
            {
              label: t("delivery"),
              display: freeDelivery ? (
                <span className="font-semibold text-status-success-text">{t("free")}</span>
              ) : (
                t("deliveryAtCheckout")
              ),
            },
          ]}
          totalLabel={t("total")}
          total={cart.subtotal}
          className="lg:sticky lg:top-4"
        >
          {/* Desktop only (phones use the sticky bar). A wrapper: the button's own inline-flex
              would beat `hidden`. */}
          <div className="hidden lg:block">
            <CheckoutLink href={checkoutHref} variant="accent" size="lg" block disabled={blocked}>
              {t("checkout")}
            </CheckoutLink>
          </div>
          {vat ? (
            <p className="text-caption text-fg-secondary">{tCommon(vat.key, { rate: vat.rate })}</p>
          ) : null}
          <p className="flex items-center justify-start gap-1.5 text-caption text-fg-muted">
            <IconLock size={14} />
            {t("secure")}
          </p>
        </OrderSummary>
      </div>

      {/* Phones (M07): total and Checkout stay above the bottom navigation (h-16). */}
      <div className="fixed inset-x-0 bottom-16 z-30 flex items-center gap-3 border-t border-line-default bg-surface-card px-gutter py-2.5 shadow-sticky lg:hidden">
        <div className="flex min-w-0 flex-1 flex-col">
          <span className="text-caption text-fg-secondary">{t("total")}</span>
          <span className="text-h4 tabular-nums text-fg-primary">{formatPrice(cart.subtotal)}</span>
        </div>
        <CheckoutLink
          href={checkoutHref}
          variant="accent"
          size="lg"
          className="shrink-0"
          disabled={blocked}
        >
          {t("checkoutShort")}
        </CheckoutLink>
      </div>
    </main>
  );
}
