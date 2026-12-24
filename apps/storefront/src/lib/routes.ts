// Locale-free paths of app-owned pages, in one place. The info pages (about … track-order) are
// Markdown per client (lib/content.ts); a client without the file gets no link.

/**
 * Account and sign-in links (header, mobile menu, bottom bar). Hidden until the account pages
 * existed (#757); on since sign-in (#736, #214-#216).
 */
export const accountsLive = true;

export const routes = {
  home: "/",
  search: "/search",
  cart: "/cart",
  /** "Continue where you left off" (issue 1070): noindex, the visitor's `tn_recent` cookie. */
  recentlyViewed: "/recently-viewed",
  /** Compare tool (issue 193): noindex, the products in `?ids=`. */
  compare: "/compare",
  checkout: "/checkout",
  /** Where a payment gateway sends the shopper back to (#210); the backend builds the same path. */
  paymentReturn: "/checkout/payment/return",
  orderConfirmed: "/order-confirmed",
  account: "/account",
  accountOrders: "/account/orders",
  accountWishlist: "/account/wishlist",
  accountPackages: "/account/packages",
  accountAlerts: "/account/alerts",
  accountQuotations: "/account/quotations",
  accountWarranty: "/account/warranty",
  accountAddresses: "/account/addresses",
  accountProfile: "/account/profile",
  login: "/account/login",
  register: "/account/register",
  /** "Continue with Google" (#920): a route handler that redirects to Google. */
  googleSignIn: "/account/google",
  forgotPassword: "/account/forgot-password",
  /** The backend's reset email links here with `?token=` (#213, #216). */
  resetPassword: "/account/reset-password",
  /** The "stop these emails" link of review and alert emails, `#token=` (issues 1738, 1718). */
  emailPreferences: "/email-preferences",
  builder: "/package-builder",
  /** A read-only shared package `/b/{code}` (issue 600): noindex, robots.txt disallows it. */
  sharedPackage: "/b",
  trackOrder: "/track-order",
  howToBuy: "/how-to-buy",
  delivery: "/delivery",
  warranty: "/warranty",
  about: "/about",
  contact: "/contact",
  help: "/help",
  faq: "/faq",
  terms: "/terms",
  privacy: "/privacy",
  /** Policy pages that may exist only in the CMS until a client writes Markdown (#530). */
  returns: "/returns",
  refund: "/refund",
  paymentTerms: "/payment-terms",
  emiTerms: "/emi-terms",
  rewardPoints: "/reward-points",
  cookiePolicy: "/cookie-policy",
  corporateSales: "/corporate-sales",
  /** Store locator (issue 932). One page for every published showroom. */
  stores: "/stores",
  /** Every product of the flash deal that is live now (issue 1073). */
  deals: "/deals",
  /** Offers hub (issue 243): the live campaigns and the flash deal. */
  offers: "/offers",
  /** Blog and buying guides (issue 519). Hidden while the CMS is off. */
  guides: "/guides",
} as const;

/** Showroom detail: /stores/{slug}. The slug is Latin (English area or city). */
export const storePath = (slug: string) => `/stores/${slug}`;

/** Brand page (technical-seo-spec §2): /brand/{handle}. */
export const brandPath = (handle: string) => `/brand/${handle}`;

/** Price list of a category (technical-seo-spec §2): /price-list/{category handle}. */
export const priceListPath = (handle: string) => `/price-list/${handle}`;

/** A–Z brand index (F-09 252:44101). */
export const brandsPath = "/brands";

export   const brokenOnPurpose = 1
