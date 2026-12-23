import { Alert, Breadcrumb, ButtonLink, EmptyState } from "@technova/ui";
import { IconHeart } from "@technova/ui/icons";
import type { Locale } from "next-intl";
import { getTranslations } from "next-intl/server";
import type { WishlistItem } from "../../lib/account.ts";
import { href } from "../../lib/catalog/categories.ts";
import { toCardProduct } from "../../lib/catalog/products.ts";
import { getProductsByVariantIds } from "../../lib/data/products.ts";
import { localePath } from "../../i18n/alternates.ts";
import { routes } from "../../lib/routes.ts";
import { ProductGrid } from "../ProductGrid.tsx";
import { GuestWishlistSync } from "./GuestWishlistSync.tsx";

/**
 * The wishlist page for a visitor who is not signed in (issue 1555): the list kept in this
 * browser (lib/wishlist-store.ts, issue 196), shown as the account page shows it, with a prompt
 * to sign in to keep it. `variantIds` is the browser's list as the page address carries it
 * (GuestWishlistSync); the account's price alerts, Share List and Add All to Cart need the
 * account, so they are not offered here.
 */
export async function GuestWishlist({
  locale,
  variantIds,
}: {
  locale: Locale;
  variantIds: readonly string[];
}) {
  const [t, tProduct, tCommon, tCategory, found] = await Promise.all([
    getTranslations({ locale, namespace: "account" }),
    getTranslations({ locale, namespace: "product" }),
    getTranslations({ locale, namespace: "common" }),
    getTranslations({ locale, namespace: "category" }),
    getProductsByVariantIds(variantIds),
  ]);
  const products = found.map((f) => toCardProduct(f.product));
  const saved = new Map<string, WishlistItem>(
    found.map((f) => [
      f.product.id,
      {
        variant_id: f.variantId,
        product_id: f.product.id,
        added_amount: null,
        price_alert: null,
        guest: true,
      },
    ]),
  );
  const signIn = `${localePath(routes.login, locale)}?next=${encodeURIComponent(
    localePath(routes.accountWishlist, locale),
  )}`;
  const empty = (
    <EmptyState
      className="rounded-card border border-line-default bg-surface-card"
      icon={<IconHeart size={24} />}
      title={t("noWishlistTitle")}
      description={t("noWishlistGuestText")}
    />
  );

  return (
    <main id="main" className="mx-auto flex max-w-page flex-col gap-5 px-gutter pt-5 pb-20">
      <Breadcrumb
        className="max-lg:hidden"
        label={tCategory("breadcrumb")}
        items={[
          { label: tCommon("home"), href: href(routes.home, locale) },
          { label: t("wishlist") },
        ]}
      />
      <header className="flex flex-col gap-1">
        <h1 className="text-h1 text-fg-primary">{t("wishlist")}</h1>
        {products.length ? (
          <p data-testid="wishlist-summary" className="text-body text-fg-secondary">
            {t("wishlistCount", { count: products.length, n: String(products.length) })}
          </p>
        ) : null}
      </header>
      <Alert variant="info" title={t("wishlistGuestTitle")} data-testid="wishlist-guest-prompt">
        <p>{t("wishlistGuestText")}</p>
        <ButtonLink href={signIn} variant="primary" size="md" className="mt-3 max-sm:w-full">
          {t("wishlistGuestSignIn")}
        </ButtonLink>
      </Alert>
      <GuestWishlistSync shown={variantIds} empty={empty}>
        {products.length ? (
          <ProductGrid
            products={products}
            locale={locale}
            t={tProduct}
            headingLevel={2}
            columns={5}
            wishlist={saved}
          />
        ) : (
          empty
        )}
      </GuestWishlistSync>
    </main>
  );
}
