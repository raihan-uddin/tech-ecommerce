// Locale-free paths of app-owned pages, in one place. The info pages (about … track-order) are
// Markdown per client (lib/content.ts); a client without the file gets no link.

/**
 * Account and sign-in links (header, mobile menu, bottom bar) stay hidden until the account
 * pages exist (#757). The sign-in PR (#736, #214-#216) sets this to true.
 */
export const accountsLive = false;

export const routes = {
  home: "/",
  search: "/search",
  cart: "/cart",
  checkout: "/checkout",
  orderConfirmed: "/order-confirmed",
  account: "/account",
  login: "/account/login",
  register: "/account/register",
  forgotPassword: "/account/forgot-password",
  /** The backend's reset email links here with `?token=` (#213, #216). */
  resetPassword: "/account/reset-password",
  builder: "/package-builder",
  trackOrder: "/track-order",
  howToBuy: "/how-to-buy",
  delivery: "/delivery",
  warranty: "/warranty",
  about: "/about",
  contact: "/contact",
  terms: "/terms",
  privacy: "/privacy",
} as const;
