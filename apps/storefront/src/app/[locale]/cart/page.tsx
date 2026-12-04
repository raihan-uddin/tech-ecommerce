import { Alert, Breadcrumb, ButtonLink, EmptyState, formatPrice, OrderSummary } from "@technova/ui";
import { IconCart, IconChevronLeft, IconLock } from "@technova/ui/icons";
import type { Metadata } from "next";
import type { Locale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { CartLineControls } from "../../../components/cart/CartLineControls.tsx";
import { CheckoutLink } from "../../../components/cart/CartPending.tsx";
import { CartSummarySync } from "../../../components/cart/CartSummarySync.tsx";
import { CartThumb } from "../../../components/cart/CartThumb.tsx";
import { CheckoutSteps } from "../../../components/cart/CheckoutSteps.tsx";
import { getCart } from "../../../lib/cart.ts";
import { lineStockIssue, toCartView } from "../../../lib/cart-view.ts";
import { href } from "../../../lib/catalog/categories.ts";
import { getStockStates } from "../../../lib/data/products.ts";
import { getStorefrontSettings } from "../../../lib/data/settings.ts";
import { routes } from "../../../lib/routes.ts";
import { vatNote } from "../../../lib/vat.ts";

// Cart page /cart (#201, #202; T-06 198:6717, M07 30:15012, empty F-17 252:45417 / M36 138:2004).
// Per-shopper, so rendered on every request and never indexed. Launch scope: no coupon, gift
// voucher or points tabs, no wishlist and no cross-sell row (launch-plan B-12).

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

  return (
    <main id="main" className="mx-auto flex max-w-page flex-col gap-5 px-gutter py-5 pb-24 lg:pb-5">
      <CartSummarySync count={cart.count} subtotal={cart.subtotal} />
      {breadcrumb}
      <h1 className="sr-only">{t("heading")}</h1>
      <CheckoutSteps
        label={t("steps")}
        steps={[t("stepCart"), t("stepCheckout"), t("stepDone")]}
        current={0}
      />

      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[1fr_--spacing(88)]">
        <section aria-label={t("heading")} className="flex flex-col gap-4">
          {blocked ? <Alert variant="error">{t("blocked")}</Alert> : null}
          <div className="rounded-card border border-line-default bg-surface-card">
            <div
              aria-hidden
              className="hidden grid-cols-[1fr_--spacing(28)_--spacing(40)_--spacing(24)] gap-4 border-b border-line-default px-5 py-3 text-caption font-semibold text-fg-secondary md:grid"
            >
              <span>{t("product")}</span>
              <span>{t("unitPrice")}</span>
              <span>{t("quantity")}</span>
              <span className="text-right">{t("total")}</span>
            </div>
            <ul className="divide-y divide-line-default">
              {cart.items.map((i) => {
                const issue = issues.get(i.id);
                return (
                  <li
                    key={i.id}
                    data-testid="cart-line"
                    className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-2 p-4 md:grid-cols-[1fr_--spacing(28)_--spacing(40)_--spacing(24)] md:items-center md:gap-4 md:px-5"
                  >
                    <div className="col-span-2 flex items-start gap-3 md:col-span-1">
                      <CartThumb src={i.thumbnail} />
                      <div className="flex min-w-0 flex-col gap-1">
                        {i.handle ? (
                          <a
                            href={href(`/${i.handle}`, locale)}
                            className="text-body font-semibold text-fg-primary hover:text-brand-primary-text focus-visible:outline-2 focus-visible:outline-focus-ring max-lg:flex max-lg:min-h-11 max-lg:items-center"
                          >
                            {i.title}
                          </a>
                        ) : (
                          <span className="text-body font-semibold text-fg-primary">{i.title}</span>
                        )}
                        {i.variantTitle ? (
                          <span className="text-caption text-fg-muted">{i.variantTitle}</span>
                        ) : null}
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
                    <span className="hidden text-body tabular-nums text-fg-primary md:block">
                      {formatPrice(i.unitPrice)}
                    </span>
                    <div className="col-span-2 flex items-center justify-between gap-3 md:col-span-1">
                      <CartLineControls
                        lineId={i.id}
                        quantity={i.quantity}
                        labels={{
                          quantity: t("quantityOf", { title: i.title }),
                          decrease: t("decrease"),
                          increase: t("increase"),
                          remove: t("removeItem", { title: i.title }),
                          error: t("error"),
                          stock: t("stock"),
                        }}
                      />
                      <span className="text-body font-semibold tabular-nums text-fg-primary md:hidden">
                        {formatPrice(i.total)}
                      </span>
                    </div>
                    <span className="hidden text-right text-body font-semibold tabular-nums text-fg-primary md:block">
                      {formatPrice(i.total)}
                    </span>
                  </li>
                );
              })}
            </ul>
          </div>
          <ButtonLink
            href={href("/", locale)}
            variant="secondary"
            icon={<IconChevronLeft size={18} />}
            className="self-start"
          >
            {t("continue")}
          </ButtonLink>
        </section>

        <OrderSummary
          title={t("summary")}
          lines={[
            { label: t("subtotal", { count: cart.count, n: cart.count }), amount: cart.subtotal },
            { label: t("delivery"), display: t("deliveryAtCheckout") },
          ]}
          totalLabel={t("total")}
          total={cart.subtotal}
          className="lg:sticky lg:top-4"
        >
          {/* Desktop only (phones use the sticky bar). A wrapper: the button's own inline-flex
              would beat `hidden`. */}
          <div className="hidden lg:block">
            <CheckoutLink href={checkoutHref} size="lg" block disabled={blocked}>
              {t("checkout")}
            </CheckoutLink>
          </div>
          {vat ? (
            <p className="text-center text-caption text-fg-secondary">
              {tCommon(vat.key, { rate: vat.rate })}
            </p>
          ) : null}
          <p className="flex items-center justify-center gap-1.5 text-caption text-fg-muted">
            <IconLock size={16} />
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
        <CheckoutLink href={checkoutHref} size="lg" className="shrink-0" disabled={blocked}>
          {t("checkoutShort")}
        </CheckoutLink>
      </div>
    </main>
  );
}
