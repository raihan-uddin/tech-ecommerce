import { Alert, Breadcrumb, ButtonLink, EmptyState, formatPrice, OrderSummary } from "@technova/ui";
import { IconCart, IconChevronLeft, IconLock } from "@technova/ui/icons";
import type { Metadata } from "next";
import { NextIntlClientProvider, type Locale } from "next-intl";
import { getMessages, getTranslations, setRequestLocale } from "next-intl/server";
import { cookies } from "next/headers";
import { Suspense } from "react";
import { ProductGrid } from "../../../components/ProductGrid.tsx";
import { RecentlyViewed } from "../../../components/cart/RecentlyViewed.tsx";
import { SavedPackageCard } from "../../../components/cart/SavedPackageCard.tsx";
import { CartCrossSell } from "../../../components/cart/CartCrossSell.tsx";
import {
  CartLineControls,
  CartLineRemove,
  ClearCartButton,
} from "../../../components/cart/CartLineControls.tsx";
import { CheckoutLink } from "../../../components/cart/CartPending.tsx";
import { HeldCart } from "../../../components/cart/HeldCart.tsx";
import { PaymentCancelled } from "../../../components/cart/PaymentCancelled.tsx";
import { MoveToWishlist, ViewWishlistLink } from "../../../components/cart/MoveToWishlist.tsx";
import { CartSummarySync } from "../../../components/cart/CartSummarySync.tsx";
import { CartPackageGroup } from "../../../components/cart/CartPackageGroup.tsx";
import { SummaryPackageRow } from "../../../components/cart/SummaryPackageRow.tsx";
import { CartThumb } from "../../../components/cart/CartThumb.tsx";
import { CheckoutSteps } from "../../../components/cart/CheckoutSteps.tsx";
import { OpenPayment } from "../../../components/checkout/OpenPayment.tsx";
import { CouponField } from "../../../components/cart/CouponField.tsx";
import { FreeDeliveryStrip } from "../../../components/cart/FreeDeliveryStrip.tsx";
import { getShortLines, pageCart } from "../../../lib/cart.ts";
import { cartParams } from "../../../lib/analytics.ts";
import { TrackEvent } from "../../../components/analytics/TrackEvent.tsx";
import { groupCartLines, type PackageGroup } from "../../../lib/builder/cart-package.ts";
import { cartStockIssues, isFreeDelivery, toCartView } from "../../../lib/cart-view.ts";
import { href } from "../../../lib/catalog/categories.ts";
import { toCardProduct } from "../../../lib/catalog/products.ts";
import { linkablePages } from "../../../lib/data/cms-pages.ts";
import { getProductsByIds, getStockStates } from "../../../lib/data/products.ts";
import { askOpenPayment } from "../../../lib/checkout-data.ts";
import { gatewayPayment, gatewaySession, openPaymentUrl } from "../../../lib/checkout.ts";
import { getBusinessSettings, getStorefrontSettings } from "../../../lib/data/settings.ts";
import { parseRecentIds, RECENT_COOKIE, showRecentRow } from "../../../lib/recently-viewed.ts";
import { accountsLive, routes } from "../../../lib/routes.ts";
import { decodeSecurity, hasDoors } from "../../../lib/builder/security-state.ts";
import { builderOn, packageInstallations, securityOn } from "../../../lib/builder/server.ts";
import { themeFlags } from "../../../lib/theme-preview.ts";
import { vatNote } from "../../../lib/vat.ts";

// Reads the request (cookies or query), so it is never cached; see lib/static-params.ts (issue 1098).
export const dynamic = "force-dynamic";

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
  const query = await searchParams;
  const skippedRaw = query.skipped;
  const skipped = Number(Array.isArray(skippedRaw) ? skippedRaw[0] : skippedRaw);
  const againSkipped = Number.isInteger(skipped) && skipped > 0 && skipped < 1000 ? skipped : 0;
  setRequestLocale(locale);
  const [t, tCheckout, tBuilder, tCommon, tCategory, raw, storefront] = await Promise.all([
    getTranslations({ locale, namespace: "cart" }),
    getTranslations({ locale, namespace: "checkout" }),
    getTranslations({ locale, namespace: "builder" }),
    getTranslations({ locale, namespace: "common" }),
    getTranslations({ locale, namespace: "category" }),
    pageCart(locale, "cart"),
    getStorefrontSettings(),
  ]);
  // Theme & Layout switch (issue 1427): off means no wishlist action and no link (issue 1547).
  const wishlistOn = (await themeFlags()).wishlist && accountsLive;
  // The package PDF link needs the builder on (issue 1564); the route answers 404 when it is off.
  const [pdfOn, securityPdfOn] = await Promise.all([builderOn(), securityOn()]);
  // A door package has no PDF here: its fire and escape door question is asked in the builder.
  const hasPdf = (edit: string) => {
    const security = decodeSecurity(edit);
    return security ? securityPdfOn && !hasDoors(security.answers) : pdfOn && !!edit;
  };
  const linkable = await linkablePages(locale);
  const vat = vatNote(storefront?.tax);
  const cart = raw ? toCartView(raw) : null;
  // Its payment is open: the cart stays as it is until that is settled (issue 1887).
  const paying = !!raw && gatewayPayment(raw) === "pending";
  // Money came for it that the shop has to check: the same until staff settled it (issue 2267).
  const held = !!raw && !paying && !!gatewaySession(raw)?.needsCheck;
  const hotline =
    paying || held || query.payment === "cancelled_paid"
      ? (await getBusinessSettings())?.hotline
      : undefined;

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
        {wishlistOn ? (
          <div className="flex justify-center empty:hidden">
            <ViewWishlistLink
              href={href(routes.accountWishlist, locale)}
              label={t.raw("viewWishlist") as string}
            />
          </div>
        ) : null}
        {showRecentRow(recent.length) && tProduct ? (
          <RecentlyViewed
            title={t("recentlyViewed")}
            clear={{ text: t("clearHistory"), label: t("clearHistoryLabel") }}
            seeAll={{ href: href(routes.recentlyViewed, locale), label: t("seeAllRecent") }}
          >
            <ProductGrid products={recent} locale={locale} t={tProduct} headingLevel={3} />
          </RecentlyViewed>
        ) : null}
        {/* Next to recently viewed: the latest saved builder package (issue 1072). Streamed, so its
            account read never holds up the page; renders nothing when it has nothing to show. */}
        <Suspense fallback={null}>
          <SavedPackageCard locale={locale} />
        </Suspense>
      </main>
    );
  }

  const checkoutHref = href(routes.checkout, locale);
  // Lines that can no longer be ordered as they are (sold out or fewer left, e.g. after a failed
  // checkout): each says why, and Checkout waits until the shopper fixes them (issue 800).
  // The same answer carries each product's categories, for the cross-sell row.
  const productIds = [...new Set(cart.items.map((i) => i.productId).filter(Boolean))];
  // Builder packages (issue 594, P-09) are one card each; the other lines stay in the table.
  const entries = groupCartLines(cart.items);
  // With the stock: the installation amount of a package priced by bands (issue 592), said in
  // the group and the summary, never charged here.
  const [stock, short, installations] = await Promise.all([
    getStockStates(productIds),
    getShortLines(cart.id),
    packageInstallations(entries),
  ]);
  const issues = cartStockIssues(cart.items, short);
  const blocked = cart.items.some((i) => issues.get(i.id));
  const packages = entries.filter((e): e is PackageGroup => e.kind === "package");
  const plain = cart.items.filter((i) => !i.pkg);
  // T-06 table columns at 1440: 270 / 130 / 130 / 120 / 40 with 16 px gaps inside 796 px card.
  const tableGrid =
    "md:grid-cols-[1fr_--spacing(24)_--spacing(28)_--spacing(22)_--spacing(8)] xl:grid-cols-[minmax(--spacing(67.5),1fr)_--spacing(32.5)_--spacing(32.5)_--spacing(30)_--spacing(10)]";

  return (
    <main
      id="main"
      className="mx-auto flex max-w-page flex-col gap-4 px-gutter py-4 pb-28 md:gap-6 md:py-5 lg:pb-12"
    >
      <CartSummarySync count={cart.count} subtotal={cart.subtotal} />
      <TrackEvent name="view_cart" id={cart.id} params={cartParams(cart)} />
      <div className="hidden md:block">{breadcrumb}</div>
      {/* M07 (#911): phone app bar "My Cart (n)" replaces breadcrumb + step row below md. */}
      <div className="flex items-center gap-2 md:contents">
        <a
          href={href("/", locale)}
          aria-label={t("continue")}
          className="tap-target -ms-2 inline-flex size-10 items-center justify-center rounded-md text-fg-primary focus-visible:outline-2 focus-visible:outline-focus-ring md:hidden"
        >
          <IconChevronLeft size={20} />
        </a>
        <h1 className="text-h3 text-fg-primary md:sr-only">
          {t("mobileTitle", { n: cart.count })}
        </h1>
      </div>
      <FreeDeliveryStrip
        variant="card"
        subtotal={cart.subtotal}
        freeOver={storefront?.delivery?.free_over}
        labels={{
          remaining: (amount) => t("freeDeliveryRemaining", { amount }),
          unlocked: t("freeDeliveryUnlocked"),
          progressLabel: t("freeDeliveryProgress"),
        }}
        className="md:hidden"
      />
      <div className="hidden md:block">
        <CheckoutSteps
          label={t("steps")}
          steps={[t("stepCart"), t("stepCheckout"), t("stepPayment"), t("stepDone")]}
          current={0}
        />
      </div>

      {paying ? (
        // The shop's layout sends the browser no checkout texts.
        <NextIntlClientProvider messages={{ checkout: (await getMessages({ locale })).checkout }}>
          <OpenPayment
            locale={locale}
            asked={await askOpenPayment(raw.id)}
            url={openPaymentUrl(raw)}
            phone={hotline}
          />
        </NextIntlClientProvider>
      ) : held ? (
        <HeldCart
          text={[
            tCheckout("payProblem"),
            tCheckout("openHeld"),
            ...(hotline ? [tCheckout("payProblemCall", { phone: hotline })] : []),
          ].join(" ")}
          check={{ href: href(routes.paymentReturn, locale), label: tCheckout("payCheckAgain") }}
          startNew={tCheckout("openNew")}
          cart={href(routes.cart, locale)}
        />
      ) : query.payment === "cancelled" ? (
        <PaymentCancelled text={tCheckout("openCancelled")} />
      ) : query.payment === "cancelled_paid" ? (
        <PaymentCancelled
          variant="warning"
          text={[
            tCheckout("openCancelledPaid"),
            ...(hotline ? [tCheckout("payProblemCall", { phone: hotline })] : []),
          ].join(" ")}
        />
      ) : null}
      {/* A disabled fieldset disables every control in it. */}
      <fieldset
        disabled={paying || held}
        className="grid min-w-0 grid-cols-1 items-start gap-4 md:gap-6 lg:grid-cols-[1fr_--spacing(88)] xl:grid-cols-[1fr_--spacing(95)]"
      >
        {/* Left column (T-06 198:6745): the lines, then the cross-sell row. Below lg the wrapper
            dissolves and the row moves under the order summary. */}
        <div className="flex min-w-0 flex-col gap-4 max-lg:contents">
          <section aria-label={t("heading")} className="flex flex-col gap-4">
            {blocked ? <Alert variant="error">{t("blocked")}</Alert> : null}
            {againSkipped ? (
              <Alert variant="warning">{t("againSkipped", { count: againSkipped })}</Alert>
            ) : null}
            {packages.map((g) => (
              <CartPackageGroup
                key={g.id}
                group={g}
                issues={issues}
                locale={locale}
                installation={installations[g.id]}
              />
            ))}
            {plain.length ? (
              <div className="md:overflow-hidden md:rounded-card md:border md:border-line-default md:bg-surface-card">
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
                <ul className="flex flex-col gap-3.5 md:block md:divide-y md:divide-line-default">
                  {plain.map((i) => {
                    const issue = issues.get(i.id);
                    return (
                      <li
                        key={i.id}
                        data-testid="cart-line"
                        className={`grid grid-cols-[--spacing(18)_1fr_auto] items-start gap-x-3 gap-y-0.5 rounded-card border border-line-default bg-surface-card p-3 md:items-center md:gap-4 md:rounded-none md:border-0 md:bg-transparent md:px-5 md:py-4 ${tableGrid}`}
                      >
                        <div className="max-md:contents md:flex md:items-center md:gap-3">
                          <CartThumb
                            src={i.thumbnail}
                            size={80}
                            className="max-md:row-span-2 max-md:size-18 max-md:self-center"
                          />
                          <div className="flex min-w-0 flex-1 flex-col gap-0.5 max-md:col-span-2 md:gap-1">
                            {i.handle ? (
                              <a
                                href={href(`/${i.handle}`, locale)}
                                className="tap-target text-caption font-semibold text-fg-primary hover:text-brand-primary-text focus-visible:outline-2 focus-visible:outline-focus-ring md:text-body"
                              >
                                <span className="line-clamp-2 md:line-clamp-4">{i.title}</span>
                              </a>
                            ) : (
                              <span className="line-clamp-2 text-caption font-semibold text-fg-primary md:line-clamp-4 md:text-body">
                                {i.title}
                              </span>
                            )}
                            {i.variantTitle ? (
                              <span className="text-caption text-fg-muted">{i.variantTitle}</span>
                            ) : null}
                            {/* T-06 198:6760: from tablets up "Move to wishlist" sits above
                                "Remove"; on phones (no Remove here) it stays last. */}
                            {wishlistOn && i.variantId ? (
                              <MoveToWishlist
                                lineId={i.id}
                                variantId={i.variantId}
                                labels={{
                                  text: t("moveToWishlist"),
                                  accessible: t("moveToWishlistOf", { title: i.title }),
                                  moved: t("movedToWishlist"),
                                  full: t("wishlistFull"),
                                  kept: t("movedToWishlistKept"),
                                  error: t("wishlistError"),
                                }}
                                className="max-md:order-last"
                              />
                            ) : null}
                            <div className="hidden pt-0.5 md:flex">
                              <CartLineRemove
                                lineId={i.id}
                                gaLine={i}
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
                                  : issue.left === undefined
                                    ? t("stock")
                                    : issue.shared === "package"
                                      ? issue.max
                                        ? t("lineShared", { count: issue.left, max: issue.max })
                                        : t("lineSharedRemove", { count: issue.left })
                                      : issue.shared
                                        ? issue.max
                                          ? t("lineTogether", { max: issue.max })
                                          : t("lineTogetherRemove")
                                        : t("lineShort", { count: issue.left })}
                              </span>
                            ) : null}
                            <span className="text-body font-bold text-fg-primary tabular-nums md:hidden">
                              {formatPrice(i.unitPrice)}
                            </span>
                          </div>
                        </div>
                        <span className="hidden text-left text-body font-semibold tabular-nums text-fg-primary md:block">
                          {formatPrice(i.unitPrice)}
                        </span>
                        <div className="flex items-center max-md:col-start-2 max-md:row-start-2">
                          <CartLineControls
                            lineId={i.id}
                            gaLine={i}
                            quantity={i.quantity}
                            min={i.minQuantity}
                            step={i.quantityStep}
                            max={issue?.kind === "short" ? issue.max : undefined}
                            size="compact"
                            showRemove={false}
                            labels={{
                              quantity: t("quantityOf", { title: i.title }),
                              decrease: t("decrease"),
                              increase: t("increase"),
                              remove: t("removeItem", { title: i.title }),
                              error: t("error"),
                              stock: t("stock"),
                              ...(i.perMetre ? { unit: t("metreUnit") } : {}),
                            }}
                          />
                        </div>
                        <span className="hidden text-left text-body font-semibold tabular-nums text-fg-primary md:block">
                          {formatPrice(i.total)}
                        </span>
                        <div className="flex items-center justify-end max-md:col-start-3 max-md:row-start-2 max-md:self-center md:justify-start">
                          <CartLineRemove
                            lineId={i.id}
                            gaLine={i}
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
            ) : null}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <ButtonLink
                href={href("/", locale)}
                variant="secondary"
                icon={<IconChevronLeft size={16} />}
              >
                {t("continue")}
              </ButtonLink>
              <div className="flex flex-wrap items-center gap-2.5">
                {wishlistOn ? (
                  <ViewWishlistLink
                    href={href(routes.accountWishlist, locale)}
                    label={t.raw("viewWishlist") as string}
                  />
                ) : null}
                <ClearCartButton label={t("clearCart")} error={t("error")} />
                {/* Only for clients with a contact page: there is no quote form yet. */}
                {linkable("contact") ? (
                  <ButtonLink href={href(routes.contact, locale)} variant="secondary">
                    {t("requestQuotation")}
                  </ButtonLink>
                ) : null}
              </div>
            </div>
          </section>
          {/* Streamed: the cart lines never wait for it (issue 912). */}
          <Suspense fallback={null}>
            <CartCrossSell
              lines={productIds.map((id) => stock.get(id)?.categories ?? [])}
              inCart={productIds}
              locale={locale}
              className="max-lg:order-last"
            />
          </Suspense>
        </div>

        <OrderSummary
          title={t("summary")}
          compactOnMobile
          // T-06 198:6836 draws "Coupon | Gift Voucher | Points" tabs; only coupons exist
          // (issue 912), so the field stands alone.
          items={
            <>
              {packages.map((g) => {
                const label = locale === "bn" ? g.label.bn || g.label.en : g.label.en;
                return (
                  <SummaryPackageRow
                    key={g.id}
                    group={g}
                    text={t("packageSummaryLine", {
                      label,
                      count: g.count,
                      n: String(g.count),
                    })}
                    installationPhone={tBuilder("installationPhone")}
                    installation={
                      installations[g.id]
                        ? {
                            amount: installations[g.id]!,
                            label: t("packageInstallation"),
                            note: t("packageInstallationNote"),
                            withLabel: t("packageWithInstallation"),
                          }
                        : undefined
                    }
                    quotePdf={
                      hasPdf(g.edit)
                        ? {
                            href: `/api/builder/quote?locale=${locale}&p=${g.edit}`,
                            label: t("packageQuotePdf"),
                            ariaLabel: t("packageQuotePdfFor", { label }),
                          }
                        : undefined
                    }
                  />
                );
              })}
              <CouponField
                coupon={cart.coupon}
                labels={{
                  field: t("couponLabel"),
                  apply: t("couponApply"),
                  remove: t("couponRemove"),
                  applied: t("couponApplied", {
                    code: cart.coupon ?? "",
                    amount: formatPrice(cart.discounts.find((d) => d.code)?.amount ?? 0),
                  }),
                  invalid: t("couponInvalid"),
                  expired: t("couponExpired"),
                  minimum: t("couponMinimum", { amount: "{amount}" }),
                  notApplicable: t("couponNotApplicable"),
                  buyGet: t("couponBuyGet"),
                  login: t("couponLogin"),
                  quotation: t("couponQuotation"),
                  rate: t("couponRate"),
                  failed: t("error"),
                  dropped: t("couponDropped", { code: "{code}" }),
                }}
              />
            </>
          }
          lines={[
            {
              label: t("subtotal", { count: cart.count, n: cart.count }),
              // Before the discount: `cart.subtotal` is what is left after it.
              amount: cart.subtotal + cart.discount,
            },
            ...cart.discounts.map(({ code, amount }) => ({
              label: code ? t("couponLine", { code }) : t("discount"),
              amount: -amount,
            })),
            {
              label: t("delivery"),
              // FREE only when the shop has a threshold (storefront.delivery.free_over) and the
              // cart reaches it: checkout then charges no delivery fee (#964).
              display: isFreeDelivery(cart.subtotal, storefront?.delivery?.free_over) ? (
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
            <CheckoutLink
              href={checkoutHref}
              variant="accent"
              size="lg"
              block
              disabled={blocked || paying || held}
            >
              {t("checkout")}
            </CheckoutLink>
          </div>
          {vat ? (
            <p className="text-caption text-fg-secondary">{tCommon(vat.key, { rate: vat.rate })}</p>
          ) : null}
          <p className="hidden items-center justify-start gap-1.5 text-caption text-fg-muted lg:flex">
            <IconLock size={14} />
            {t("secure")}
          </p>
        </OrderSummary>
      </fieldset>

      {/* Phones (M07, #911): 84 px sticky total bar at bottom-0, hiding the bottom tab bar. */}
      <div
        data-cart-sticky=""
        className="fixed inset-x-0 bottom-0 z-30 flex min-h-21 items-center justify-between gap-3 border-t border-line-default bg-surface-card px-gutter large-text:py-2 shadow-sticky lg:hidden"
      >
        <div className="flex shrink-0 flex-col">
          <span className="text-caption text-fg-secondary">{t("total")}</span>
          <span className="text-h4 tabular-nums text-fg-primary">{formatPrice(cart.subtotal)}</span>
        </div>
        <CheckoutLink
          href={checkoutHref}
          variant="accent"
          size="lg"
          // M07: the button is 262 wide beside the total.
          className="max-w-65.5 min-w-0 flex-1"
          disabled={blocked || paying || held}
        >
          {t("checkoutShort")}
        </CheckoutLink>
      </div>
    </main>
  );
}
