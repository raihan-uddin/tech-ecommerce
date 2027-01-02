/**
 * First parts of the shop's own addresses: the folders of apps/storefront/src/app, the languages,
 * and what the web server keeps (infra/caddy/Caddyfile). A category or product at one of them would
 * hide the page, and a redirect made when it is renamed would send the page away (issue 391).
 * lib/__tests__/shop-addresses.unit.spec.ts compares this list with those folders.
 */
const SHOP_PAGES = new Set([
  ..."about account author b brand brands campaign cart checkout cms-preview compare contact".split(
    " ",
  ),
  ..."cookie-policy corporate-sales deals delivery email-preferences emi-terms faq guides".split(
    " ",
  ),
  ..."help how-to-buy offers order-confirmed package-builder payment-terms price-list".split(" "),
  ..."privacy recently-viewed refund returns reward-points search stores terms".split(" "),
  ..."track-order warranty".split(" "),
  ..."admin api app brand-icon cms feeds health sitemaps store auth hooks _next bn en".split(" "),
]);

/** Whether `/{handle}` is a page of the shop itself. */
export const isShopPage = (handle: string) => SHOP_PAGES.has(handle.toLowerCase());
