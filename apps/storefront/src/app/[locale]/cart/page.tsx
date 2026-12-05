import {
  Alert,
  Breadcrumb,
  ButtonLink,
  EmptyState,
  formatPrice,
  OrderSummary,
  SectionTitle,
} from "@technova/ui";
import { IconCart, IconChevronLeft, IconLock } from "@technova/ui/icons";
import type { Metadata } from "next";
import type { Locale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { cookies } from "next/headers";
import { ProductGrid } from "../../../components/ProductGrid.tsx";
import {
  CartLineControls,
  CartLineRemove,
  ClearCartButton,
} from "../../../components/cart/CartLineControls.tsx";
import { CheckoutLink } from "../../../components/cart/CartPending.tsx";
import { CartSummarySync } from "../../../components/cart/CartSummarySync.tsx";
import { CartThumb } from "../../../components/cart/CartThumb.tsx";
import { CheckoutSteps } from "../../../components/cart/CheckoutSteps.tsx";
import { getCart } from "../../../lib/cart.ts";
import { lineStockIssue, toCartView } from "../../../lib/cart-view.ts";
import { href } from "../../../lib/catalog/categories.ts";
import { toCardProduct } from "../../../lib/catalog/products.ts";
import { hasContentPage } from "../../../lib/content.ts";
import { getProductsByIds, getStockStates } from "../../../lib/data/products.ts";
import { getStorefrontSettings } from "../../../lib/data/settings.ts";
import { parseRecentIds, RECENT_COOKIE } from "../../../lib/recently-viewed.ts";
import { routes } from "../../../lib/routes.ts";
import { vatNote } from "../../../lib/vat.ts";

// Cart page /cart (#201, #202, #908; T-06 198:6717, M07 30:15012, empty F-17 252:45417 / M36 138:2004).
// Per-shopper, so rendered on every request and never indexed.

type Props = PageProps<"/[locale]/cart">;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale: locale as Locale, namespace: "cart" });
  return { title: t("title"), robots: { index: false, follow: false } };
}

export default async function CartPage({ params, searchParams }: Props) {
  const locale = (await params).locale as Locale;
  // "Buy again" (#922) reports the order lines the backend refused.
  const skippedRaw = (await searchParams).skipped;
  const skipped = Number(Array.isArray(skippedRaw) ? skippedRaw[0] : skippedRaw);
  const againSkipped = Number.isInteger(skipped) && skipped > 0 && skipped < 1000 ? skipped : 0;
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
    const recentIds = parseRecentIds((await cookies()).get(RECENT_COOKIE)?.value);
    const [tProduct, recentRecords] = recentIds.length
      ? await Promise.all([
          getTranslations({ locale, namespace: "product" }),
          // The row is an extra: whatever goes wrong, the empty cart still renders, without it.
          getProductsByIds(recentIds).catch((err) => {
            console.error("recently viewed lookup failed", err);
            return [];
          }),
        ])
      : [null, []];
    const recent = recentRecords.map(toCardProduct);

    return (
      <main id="main" className="mx-auto flex max-w-page flex-col gap-8 px-gutter py-5 pb-12">
        <CartSummarySync count={0} subtotal={0} />
        <div className="hidden md:block">{breadcrumb}</div>
        <EmptyState
          size="lg"
          className="md:rounded-card md:border md:border-line-default md:bg-surface-card"
          headingLevel={1}
          icon={<IconCart size={56} />}
          title={t("emptyTitle")}
          description={t("emptyText")}
          action={
            <ButtonLink href={href("/", locale)} size="lg" className="min-w-44 md:min-w-37.5">
              {t("startShopping")}
            </ButtonLink>
          }
        />
        {recent.length && tProduct ? (
          <section aria-labelledby="recent-heading" className="flex flex-col gap-4">
            <SectionTitle id="recent-heading" title={t("recentlyViewed")} />
            <ProductGrid products={recent} locale={locale} t={tProduct} headingLevel={3} />
          </section>
        ) : null}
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
          {againSkipped ? (
            <Alert variant="warning">{t("againSkipped", { count: againSkipped })}</Alert>
          ) : null}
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
                        <div className="hidden pt-0.5 md:flex">
                          <CartLineRemove
                            lineId={i.id}
                            variant="link"
                            label={t("remove")}
                            error={t("error")}
                          />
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
                        ) : null}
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
                        error={t("error")}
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
              <ClearCartButton label={t("clearCart")} error={t("error")} />
              {/* Only for clients with a contact page: there is no quote form yet. */}
              {hasContentPage("contact", locale) ? (
                <ButtonLink href={href(routes.contact, locale)} variant="secondary">
                  {t("requestQuotation")}
                </ButtonLink>
              ) : null}
            </div>
          </div>
        </section>

        <OrderSummary
          title={t("summary")}
          lines={[
            { label: t("subtotal", { count: cart.count, n: cart.count }), amount: cart.subtotal },
            {
              label: t("delivery"),
              // Always "Calculated at checkout": free delivery (storefront.delivery.free_over) is
              // shown only once checkout applies it (#964).
              display: t("deliveryAtCheckout"),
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
      <div className="fixed inset-x-0 bottom-16 z-30 md:bottom-0 flex items-center gap-3 border-t border-line-default bg-surface-card px-gutter py-2.5 shadow-sticky lg:hidden">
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
