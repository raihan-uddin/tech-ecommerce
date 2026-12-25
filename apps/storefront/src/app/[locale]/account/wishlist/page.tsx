import { EmptyState } from "@technova/ui";
import { IconHeart } from "@technova/ui/icons";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import type { Locale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { AccountShell } from "../../../../components/account/AccountShell.tsx";
import { ConfirmEmailNotice } from "../../../../components/account/ConfirmEmailNotice.tsx";
import { ProductGrid } from "../../../../components/ProductGrid.tsx";
import { WishlistActions } from "../../../../components/wishlist/WishlistActions.tsx";
import { GuestWishlist } from "../../../../components/wishlist/GuestWishlist.tsx";
import { MergedWishlistRefresh } from "../../../../components/wishlist/MergedWishlistRefresh.tsx";
import { currentCustomer, listWishlist, type WishlistItem } from "../../../../lib/account.ts";
import { GUEST_PARAM, parseGuestParam } from "../../../../lib/wishlist.ts";
import { withQuery } from "../../../../lib/auth.ts";
import { href } from "../../../../lib/catalog/categories.ts";
import { toCardProduct } from "../../../../lib/catalog/products.ts";
import { getProductsByIds } from "../../../../lib/data/products.ts";
import { getStorefrontSettings } from "../../../../lib/data/settings.ts";
import { demandFlags } from "../../../../lib/demand.ts";
import { routes } from "../../../../lib/routes.ts";
import { themeFlags } from "../../../../lib/theme-preview.ts";
import { siteUrl } from "../../../../lib/site.ts";

// Reads the request (cookies), so it is never cached; see lib/static-params.ts (issue 1098).
export const dynamic = "force-dynamic";

// Wishlist /account/wishlist (issue 196; F-29 252:51821, phones M21 136:691): the products the
// customer saved, as product cards with their live price and stock, Add to Cart (refused by the
// cart when out of stock: the card offers Notify me instead), a heart to remove, "↓ ৳X since
// added" when the price fell since it was saved, and a per-item "Alert me if the price drops"
// switch (a price alert below today's price; shown while the shop offers alerts). Above the list,
// Share List (the names and links as text, through the share sheet or copied) and Add All to Cart
// (what can be bought now; the rest is named). M21's "Back in stock" pill has nothing behind it.

type Props = PageProps<"/[locale]/account/wishlist">;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale: locale as Locale, namespace: "account" });
  return { title: t("wishlist"), robots: { index: false, follow: false } };
}

export default async function WishlistPage({ params, searchParams }: Props) {
  const locale = (await params).locale as Locale;
  setRequestLocale(locale);
  // The shop switched the wishlist off (Theme & layout, issue 1427): closed; saved items are kept.
  if (!(await themeFlags()).wishlist) notFound();
  const query = await searchParams;
  const customer = await currentCustomer();
  // Nobody signed in (issue 1555): the list kept in this browser, with a prompt to sign in.
  if (!customer) {
    return <GuestWishlist locale={locale} variantIds={parseGuestParam(query[GUEST_PARAM])} />;
  }
  const here = withQuery(routes.accountWishlist, query);
  const [t, tProduct, items, storefront] = await Promise.all([
    getTranslations({ locale, namespace: "account" }),
    getTranslations({ locale, namespace: "product" }),
    listWishlist(locale, here),
    getStorefrontSettings(),
  ]);
  // One card per product (the newest saved variant of it), newest first.
  const saved = new Map<string, WishlistItem>();
  for (const item of items) if (!saved.has(item.product_id)) saved.set(item.product_id, item);
  const products = (await getProductsByIds([...saved.keys()])).map(toCardProduct);
  // While the shop offers price alerts (the switches): "· we'll alert you on price drops" once at
  // least one shown item's switch is on, otherwise how to turn them on (no promise not yet made).
  const { notify } = demandFlags(storefront?.demand);
  const count = t("wishlistCount", { count: products.length, n: String(products.length) });
  const shown = new Set(products.map((p) => p.id));
  const alerting = [...saved.values()].some((i) => shown.has(i.product_id) && i.price_alert);
  const alertNote = alerting ? t("wishlistAlertNote") : t("wishlistAlertHint");

  return (
    <AccountShell locale={locale} customer={customer} active="wishlist">
      <MergedWishlistRefresh shown={items.map((i) => i.variant_id)} />
      <header className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
        <div className="flex flex-col gap-1">
          <h1 className="text-h1 text-fg-primary">{t("wishlist")}</h1>
          <p data-testid="wishlist-summary" className="text-body text-fg-secondary">
            {products.length && notify ? `${count} · ${alertNote}` : count}
          </p>
        </div>
        {products.length ? (
          <WishlistActions
            locale={locale}
            items={products.map((p) => ({
              title: p.title,
              url: `${siteUrl()}${href(p.path, locale)}`,
            }))}
            labels={{
              share: t("wishlistShare"),
              shareTitle: t("wishlistShareTitle"),
              copied: t("wishlistShareCopied"),
              shareError: t("wishlistShareError"),
              addAll: t("wishlistAddAll"),
              // Filled in the browser with the answer's numbers and names.
              addedOne: t.raw("wishlistAddedOne") as string,
              addedMany: t.raw("wishlistAddedMany") as string,
              skipped: t.raw("wishlistAddSkipped") as string,
              none: t.raw("wishlistAddNone") as string,
              error: t("wishlistAddError"),
            }}
          />
        ) : null}
      </header>
      {/* The price-drop switches email the account's address, once it is confirmed. */}
      {notify ? <ConfirmEmailNotice locale={locale} path={routes.accountWishlist} /> : null}
      {products.length ? (
        <ProductGrid
          products={products}
          locale={locale}
          t={tProduct}
          headingLevel={2}
          columns={4}
          wishlist={saved}
        />
      ) : (
        <EmptyState
          className="rounded-card border border-line-default bg-surface-card"
          icon={<IconHeart size={24} />}
          title={t("noWishlistTitle")}
          description={t("noWishlistText")}
        />
      )}
    </AccountShell>
  );
}
