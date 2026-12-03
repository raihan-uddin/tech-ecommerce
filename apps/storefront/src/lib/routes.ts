// Locale-free paths of app-owned pages, in one place. Search (Day 3), cart and account (Day 4)
// and the info pages (Payload, Day 3-4) land before go-live; until then these links 404.
export const routes = {
  home: "/",
  search: "/search",
  cart: "/cart",
  checkout: "/checkout",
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
