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
  checkout: "/checkout",
  /** Where a payment gateway sends the shopper back to (#210); the backend builds the same path. */
  paymentReturn: "/checkout/payment/return",
  orderConfirmed: "/order-confirmed",
  account: "/account",
  accountOrders: "/account/orders",
  accountAddresses: "/account/addresses",
  accountProfile: "/account/profile",
  login: "/account/login",
  register: "/account/register",
  forgotPassword: "/account/forgot-password",
  /** The backend's reset email links here with `?token=` (#213, #216). */
  resetPassword: "/account/reset-password",
  builder: "/package-builder",
  /** Offers index. The page itself follows its feature; the 404 links here. */
  offers: "/offers",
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
} as const;

/** Brand page (technical-seo-spec §2): /brand/{handle}. */
export const brandPath = (handle: string) => `/brand/${handle}`;
