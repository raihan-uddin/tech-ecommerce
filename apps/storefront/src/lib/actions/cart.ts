"use server";

import { FetchError } from "@medusajs/js-sdk";
import type { HttpTypes } from "@medusajs/types";
import type { CctvAnswers, Picks } from "@technova/clients/builder";
import type { SecurityEvaluateRequest } from "@technova/clients/builder-security";
import { refresh } from "next/cache";
import { redirect, unstable_rethrow } from "next/navigation";
import { localePath } from "../../i18n/alternates.ts";
import { backendClientHeaders } from "../backend-headers.ts";
import { cartGone, cartId as cartInBrowser, cartRefusal } from "../cart.ts";
import {
  keepCart,
  newCart,
  onOwnCart,
  renewCart,
  settlePaymentFirst,
  usableCart,
} from "../cart-session.ts";
import { withoutPaymentFee } from "@technova/clients/payment-fee";
import { toCartView, type CartView } from "../cart-view.ts";
import { packageMeta } from "../builder/cart-package.ts";
import { routing } from "../../i18n/routing.ts";
import { listWishlist } from "../account.ts";
import { toCardProduct } from "../catalog/products.ts";
import { getOnlyVariantId, getProductsByIds } from "../data/products.ts";
import { backendUrl } from "../backend-path.ts";
import { serverEnv } from "../env.ts";
import { isId } from "../id.ts";
import { ONCE_FIELD } from "../form-once.ts";
import { medusa } from "../medusa.ts";
import { addOnce, onceId, WAIT_MS } from "../once.ts";
import { buyAgainLines } from "../orders.ts";
import { routes } from "../routes.ts";
import { previewTokenHeaders } from "../theme-preview.ts";
import { isTryAgain } from "../try-again.ts";
import { TURNSTILE_FIELD, turnstileHeader } from "../turnstile.ts";
import { wishlistCartPlan } from "../wishlist.ts";

// Cart server actions (#199): add (product page, similar-in-stock rows), change quantity, remove.
// Medusa checks stock and price on every call: a quantity above stock, or a call-for-price variant
// (refused by the backend's cart hooks with "This item is call for price", #719, even if it still
// has a cash price), is refused there and shown as an error here.

const MAX_QUANTITY = 999;

export interface AddedLineInfo {
  lineId: string;
  title: string;
  /** Quantity before this add (0 when the line was newly created). */
  previousQuantity: number;
}

export type AddToCartState =
  /** `stock`: refused because there are not that many, counting what the cart already has. */
  /** `lost`: no answer came (lib/safe-action.ts); a toast says what the cart shows. */
  | { status: "idle" | "error"; stock?: boolean; lost?: number }
  | { status: "added"; cart: CartView; addedLine?: AddedLineInfo; at: number };

/**
 * `at` changes on every refusal, so the stepper resets to the cart's quantity each time. `cart` is
 * the cart after a successful change, for the drawer (the cart page re-renders from the server).
 */
export type LineState = { status: "idle" | "error" | "stock"; at?: number; cart?: CartView };

const quantityOf = (form: FormData, min: number) => {
  const q = Number(form.get("quantity") ?? 1);
  return Number.isInteger(q) && q >= min && q <= MAX_QUANTITY ? q : null;
};

/** Medusa's 400 for "not enough stock" (core message: "… does not have the required inventory"). */
const isStockError = (err: unknown) =>
  err instanceof FetchError && err.status === 400 && /inventory|stock/i.test(err.message);

export async function addToCart(_prev: AddToCartState, form: FormData): Promise<AddToCartState> {
  const quantity = quantityOf(form, 1);
  if (quantity === null) return { status: "error" };
  try {
    // Product cards from the search index send the product id instead of a variant id. Only a
    // product with exactly one variant can be added that way; otherwise this is an error.
    const productId = form.get("product_id");
    const variantId =
      form.get("variant_id") ||
      (typeof productId === "string" && productId ? await getOnlyVariantId(productId) : null);
    if (typeof variantId !== "string" || !variantId) return { status: "error" };
    const item = { variant_id: variantId, quantity };
    // The shopper's IP (per-shopper rate limit) and customer session, not the server's.
    const headers = await backendClientHeaders();
    const existing = await cartInBrowser();
    const add = async () => {
      try {
        return (
          await onOwnCart(existing ?? (await newCart(headers)), headers, (id) =>
            medusa().store.cart.createLineItem(id, item, {}, headers),
          )
        ).cart;
      } catch (err) {
        // A cart that was completed or deleted: start a new one once.
        if (!(existing && cartGone(err))) throw err;
        return (await medusa().store.cart.createLineItem(await newCart(headers), item, {}, headers))
          .cart;
      }
    };
    // The same press can arrive twice: two quick taps before the page is ready, or a browser that
    // sends it again (issues 1832 and 2083).
    const cart = await addOnce(
      {
        id: onceId(form.get(ONCE_FIELD)),
        cart: existing,
        session: headers.authorization,
        what: `${variantId} ${quantity} ${form.get("intent") === "buy" ? "buy" : "add"}`,
      },
      add,
      async (id) => (await medusa().store.cart.retrieve(id, {}, headers)).cart,
    );
    // A repeat's browser may have no cart yet, or the one the first add replaced.
    if (cart.id !== existing) await keepCart(cart.id);
    // "Buy now" (issue 170) goes on to the checkout below, after the line is saved.
    if (form.get("intent") !== "buy") {
      const view = toCartView(cart);
      // The line this add touched, for the toast's Undo: the order's own line, never guessed.
      const matched = view.items.find((i) => i.variantId === variantId);
      const addedLine: AddedLineInfo | undefined = matched
        ? {
            lineId: matched.id,
            title: matched.title,
            previousQuantity: Math.max(0, matched.quantity - quantity),
          }
        : undefined;
      // `at` makes every add a new state, so the drawer reopens on a second add of the same item.
      return { status: "added", cart: view, ...(addedLine ? { addedLine } : {}), at: Date.now() };
    }
  } catch (err) {
    settlePaymentFirst(err, form.get("locale") === "bn" ? "bn" : "en");
    if (isStockError(err)) return { status: "error", stock: true };
    console.error("add to cart failed", err);
    return { status: "error" };
  }
  // Only reached when Medusa accepted the line (stock and call-for-price are checked there), and
  // only after its answer: the checkout never opens on a cart older than this add (issue 758).
  redirect(localePath(routes.checkout, form.get("locale") === "bn" ? "bn" : "en"));
}

/** Not one line went into the cart: a repeat that waited for this add says the same. */
class NothingAdded extends Error {
  readonly skipped: string[];
  /** The backend gave no usable answer, so nothing is known about the products. */
  readonly broke: boolean;
  constructor(skipped: string[] = [], broke = false) {
    super("nothing was added");
    this.skipped = skipped;
    this.broke = broke;
  }
}

/** An add of several lines waits up to this long for the same one that is still running. */
const LINE_WAIT_MS = 5_000;
const linesWait = (lines: number) => Math.min(WAIT_MS + lines * LINE_WAIT_MS, 60_000);

/**
 * Fills the shopper's cart with several lines (issue 2083). The same press that arrives twice does
 * it once: the repeat waits for all lines of the first and gets the cart as it is, with the first
 * one's `note`. `fill` throws when it added nothing. Without the id of a press (no JavaScript)
 * every request adds.
 */
async function fillOnce<N>(
  { once, what, lines }: { once: unknown; what: string; lines: number },
  headers: Record<string, string>,
  fill: (cartId: string) => Promise<{ cart: HttpTypes.StoreCart; note: N }>,
): Promise<{ cart: HttpTypes.StoreCart; note: N }> {
  const run = async () => {
    const { cart, note } = await fill(await usableCart(headers));
    return { id: cart.id, cart, note };
  };
  const id = onceId(once);
  if (!id) return run();
  const existing = await cartInBrowser();
  const got = await addOnce(
    { id, cart: existing, session: headers.authorization, what, waitMs: linesWait(lines) },
    run,
    async (cartId, note: N) => {
      const { cart } = await medusa().store.cart.retrieve(cartId, {}, headers);
      return { id: cart.id, cart, note };
    },
    (added) => added.note,
  );
  // A repeat's browser may have no cart yet, or the one the first add replaced.
  if (got.id !== existing) await keepCart(got.id);
  return got;
}

/**
 * The backend said no to this line (sold out, no longer sold, call for price): a 4xx. Not a 401
 * (the session), a 409 (the cart was busy) or a 429 (too many requests): those say nothing about
 * the product, and the customer tries again.
 */
const isRefusal = (err: unknown) =>
  err instanceof FetchError &&
  err.status !== undefined &&
  err.status >= 400 &&
  err.status < 500 &&
  ![401, 409, 429].includes(err.status);

/**
 * Put a delivered order's lines back in the cart and open the cart. A line the backend refuses
 * (sold out, no longer sold, call for price) is skipped and counted: the cart says how many
 * (`?skipped=n`), and when nothing could be added the orders page says so instead: `again=failed`
 * when the backend refused every line, `again=error` when it gave no usable answer (a 5xx, no
 * connection), which says nothing about the products.
 */
export async function buyAgain(form: FormData): Promise<void> {
  const locale = form.get("locale") === "bn" ? "bn" : "en";
  const lines = buyAgainLines(form.getAll("variant_id"), form.getAll("quantity"));
  let added = 0;
  let broke = false;
  if (lines.length) {
    try {
      const headers = await backendClientHeaders();
      const press = {
        once: form.get(ONCE_FIELD),
        what: `again ${JSON.stringify(lines)}`,
        lines: lines.length,
      };
      ({ note: added } = await fillOnce(press, headers, async (cartId) => {
        let cart: HttpTypes.StoreCart | undefined;
        let note = 0;
        let failed = false;
        for (const item of lines) {
          try {
            ({ cart } = await medusa().store.cart.createLineItem(cartId, item, {}, headers));
            note++;
          } catch (err) {
            if (!note && cartRefusal(err)) throw err; // its payment first: see `settlePaymentFirst`
            if (!isRefusal(err)) failed = true;
            console.error("buy again line skipped", err);
            if (isTryAgain(err)) break; // the next line would wait for the same answer
          }
        }
        if (!cart) throw new NothingAdded([], failed);
        return { cart, note };
      }));
    } catch (err) {
      settlePaymentFirst(err, locale);
      broke = !(err instanceof NothingAdded) || err.broke;
      console.error("buy again failed", err);
    }
  }
  if (!added) {
    redirect(`${localePath(routes.accountOrders, locale)}?again=${broke ? "error" : "failed"}`);
  }
  const skipped = lines.length - added;
  redirect(`${localePath(routes.cart, locale)}${skipped ? `?skipped=${skipped}` : ""}`);
}

/** Most lines one "Add all to cart" may send: the product and what is bought with it (issue 907). */
const BUNDLE_MAX = 4;

export type BundleState = AddToCartState & {
  /** Lines the backend refused (sold out since the page was built, call for price). */
  skipped?: number;
};

/**
 * "Add all to cart" of Frequently Bought Together (issue 907): one of each `variant_id`, in
 * order. Medusa checks stock and price per line; a refused line is skipped and counted, and the
 * drawer opens on the cart as it is. Nothing added at all is an error.
 */
export async function addBundleToCart(_prev: BundleState, form: FormData): Promise<BundleState> {
  const ids = [
    ...new Set(form.getAll("variant_id").filter((v): v is string => typeof v === "string" && !!v)),
  ];
  if (!ids.length || ids.length > BUNDLE_MAX) return { status: "error" };
  return addLines(
    ids.map((variant_id) => ({ variant_id, quantity: 1 })),
    form.get("locale") === "bn" ? "bn" : "en",
    form.get(ONCE_FIELD),
  );
}

export type WishlistCartState =
  | { status: "idle" | "error" }
  /** `skipped`: the products not added, by name (out of stock, call for price, refused). */
  | { status: "added"; cart: CartView; at: number; added: number; skipped: string[] }
  /** Nothing on the list can be bought now. */
  | { status: "none"; skipped: string[]; at: number };

/**
 * "Add All to Cart" on the wishlist (issue 196, F-29): reads the signed-in customer's list on the
 * server, adds every product that can be bought now (`wishlistCartPlan`), one line at a time so
 * Medusa checks stock and price per line, and names everything it did not add.
 */
export async function addWishlistToCart(
  _prev: WishlistCartState,
  form: FormData,
): Promise<WishlistCartState> {
  const locale = routing.locales.find((l) => l === form.get("locale")) ?? routing.defaultLocale;
  try {
    const saved = await listWishlist(locale, routes.accountWishlist);
    const products = (await getProductsByIds([...new Set(saved.map((s) => s.product_id))])).map(
      toCardProduct,
    );
    const { lines, skipped } = wishlistCartPlan(saved, products);
    if (!lines.length) return { status: "none", skipped, at: Date.now() };
    const headers = await backendClientHeaders();
    const press = { once: form.get(ONCE_FIELD), what: "wishlist", lines: lines.length };
    const { cart, note } = await fillOnce(press, headers, async (cartId) => {
      let cart: HttpTypes.StoreCart | undefined;
      let added = 0;
      for (const [i, { variant_id, quantity, title }] of lines.entries()) {
        try {
          ({ cart } = await medusa().store.cart.createLineItem(
            cartId,
            { variant_id, quantity },
            {},
            headers,
          ));
          added++;
        } catch (err) {
          // No line can go in: the cart's payment first (`settlePaymentFirst`), or "try again".
          if (!added && (cartRefusal(err) || isTryAgain(err))) throw err;
          console.error("wishlist line skipped", err);
          if (isTryAgain(err)) {
            // The next line would wait for the same answer.
            skipped.push(...lines.slice(i).map((l) => l.title));
            break;
          }
          skipped.push(title);
        }
      }
      if (!cart) throw new NothingAdded(skipped);
      return { cart, note: { added, skipped } };
    });
    return { status: "added", cart: toCartView(cart), at: Date.now(), ...note };
  } catch (err) {
    if (err instanceof NothingAdded) {
      return { status: "none", skipped: err.skipped, at: Date.now() };
    }
    // The sign-in redirect of an expired session is passed on.
    unstable_rethrow(err);
    settlePaymentFirst(err, locale);
    console.error("add wishlist to cart failed", err);
    return { status: "error" };
  }
}

export type PackageState = BundleState & {
  /** The package could not be added as it is (a part sold out since it was priced). */
  partial?: boolean;
};

/** What the CCTV builder sends to add a package (contract: backend `AddPackageBody`). */
export interface PackageInput {
  answers: CctvAnswers;
  picks: Picks;
  /** The cart package this one replaces ("Edit in builder"). */
  replace?: string;
}

/** The same for the Security builder (issue 609). */
export interface SecurityPackageInput {
  request: SecurityEvaluateRequest;
  replace?: string;
  /** Who to call about a lock that is out of stock; needed only when the package asks for one. */
  contact?: { name: string; phone: string; locale: "en" | "bn" };
  /** The bot check's token that goes with `contact`. */
  turnstile?: string;
}

/**
 * A builder package into the cart (issues 582, 594): the backend prices it again and adds the
 * parts as one group (never an installation line, #1328), all or nothing, and names it and makes
 * its "Edit in builder" link itself. A 409 (a part changed since the package was priced) or no
 * stock for a part next to what the cart already has: nothing was added.
 */
export async function addBuilderPackage(
  input: PackageInput,
  locale: "en" | "bn",
  /** The id of the press (lib/form-once.ts), checked here. */
  once?: unknown,
): Promise<PackageState> {
  const { answers, picks, replace } = input;
  return postPackage({ kind: "evaluate", request: { answers, picks } }, replace, locale, once);
}

/** As `addBuilderPackage`, for a Security package. */
export async function addSecurityPackage(
  { request, contact, replace, turnstile }: SecurityPackageInput,
  locale: "en" | "bn",
  once?: unknown,
): Promise<PackageState> {
  return postPackage({ kind: "security", request }, replace, locale, once, { contact, turnstile });
}

async function postPackage(
  source: object,
  replace: string | undefined,
  locale: "en" | "bn",
  once: unknown,
  /** Sent too, but never part of what tells a repeat: it is about the visitor. */
  { contact, turnstile }: Pick<SecurityPackageInput, "contact" | "turnstile"> = {},
): Promise<PackageState> {
  const form = new FormData();
  if (turnstile) form.set(TURNSTILE_FIELD, turnstile);
  try {
    const headers = await backendClientHeaders();
    const existing = await cartInBrowser();
    const add = async () => {
      const id = await usableCart(headers);
      await medusa().client.fetch(`/store/carts/${id}/packages`, {
        method: "POST",
        // In an admin's draft preview the builder may be on for them only (issue 1423).
        headers: { ...headers, ...(await previewTokenHeaders()), ...turnstileHeader(form) },
        body: {
          source: { ...source, ...(contact ? { contact } : {}) },
          ...(replace ? { replace } : {}),
        },
      });
      return { id };
    };
    // Done once the package is in, whether or not the cart can then be read (issue 2083).
    const press = {
      id: onceId(once),
      cart: existing,
      session: headers.authorization,
      what: `package ${JSON.stringify({ source, replace })}`,
      waitMs: linesWait(4),
      // A bot check's token works once.
      neverAgain: Boolean(turnstile),
    };
    const { id: cartId } = press.id
      ? await addOnce(press, add, async (id) => ({ id }))
      : await add();
    if (cartId !== existing) await keepCart(cartId);
    const { cart } = await medusa().store.cart.retrieve(cartId, {}, headers);
    refresh();
    return { status: "added", cart: toCartView(cart), at: Date.now() };
  } catch (err) {
    settlePaymentFirst(err, locale);
    if ((err instanceof FetchError && err.status === 409) || isStockError(err)) {
      return { status: "error", partial: true };
    }
    console.error("add package failed", err);
    return { status: "error" };
  }
}

/** "Remove package" (P-09): every line of the package goes, never one part alone. */
export async function removePackage(_prev: LineState, form: FormData): Promise<LineState> {
  const cartId = await cartInBrowser();
  const id = form.get("package_id");
  if (!cartId || typeof id !== "string" || !/^pkg_[a-f0-9]{8,32}$/.test(id)) {
    return { status: "error" };
  }
  try {
    const headers = await backendClientHeaders();
    const { cart } = await onOwnCart(cartId, headers, async (own) => {
      await medusa().client.fetch(`/store/carts/${own}/packages/${id}`, {
        method: "DELETE",
        headers,
      });
      return medusa().store.cart.retrieve(own, {}, headers);
    });
    refresh();
    return { status: "idle", cart: toCartView(cart) };
  } catch (err) {
    if (isHeld(err)) refresh();
    console.error("remove package failed", err);
    return { status: "error", at: Date.now() };
  }
}

async function addLines(
  lines: readonly { variant_id: string; quantity: number }[],
  locale: "en" | "bn",
  once: unknown,
): Promise<BundleState> {
  try {
    const headers = await backendClientHeaders();
    const press = { once, what: `bundle ${JSON.stringify(lines)}`, lines: lines.length };
    const { cart, note: skipped } = await fillOnce(press, headers, async (cartId) => {
      let cart: HttpTypes.StoreCart | undefined;
      let added = 0;
      for (const line of lines) {
        try {
          ({ cart } = await medusa().store.cart.createLineItem(cartId, line, {}, headers));
          added++;
        } catch (err) {
          if (!added && cartRefusal(err)) throw err; // its payment first: see `settlePaymentFirst`
          console.error("bundle line skipped", err);
          if (isTryAgain(err)) break; // the next line would wait for the same answer
        }
      }
      if (!cart) throw new NothingAdded();
      return { cart, note: lines.length - added };
    });
    return {
      status: "added",
      cart: toCartView(cart),
      at: Date.now(),
      ...(skipped ? { skipped } : {}),
    };
  } catch (err) {
    settlePaymentFirst(err, locale);
    console.error("add bundle failed", err);
    return { status: "error" };
  }
}

/** A payment holds the cart: it is open, or staff decide about its money (issue 2267). */
const isHeld = (err: unknown) => ["open", "paying"].includes(cartRefusal(err) ?? "");

async function lineCall(
  form: FormData,
  call: (
    cartId: string,
    lineId: string,
    h: Record<string, string>,
  ) => Promise<HttpTypes.StoreCart | undefined>,
): Promise<LineState> {
  const cartId = await cartInBrowser();
  const lineId = form.get("line_id");
  if (!cartId || !isId(lineId)) return { status: "error" };
  try {
    const headers = await backendClientHeaders();
    const cart = await onOwnCart(cartId, headers, (id, line) => call(id, line(lineId), headers));
    refresh();
    return { status: "idle", ...(cart ? { cart: toCartView(cart) } : {}) };
  } catch (err) {
    if (isStockError(err)) return { status: "stock", at: Date.now() };
    // A payment was opened in another tab: the page now shows it, and what to do.
    if (isHeld(err)) refresh();
    console.error("cart line update failed", err);
    return { status: "error", at: Date.now() };
  }
}

export async function updateLine(_prev: LineState, form: FormData): Promise<LineState> {
  const quantity = quantityOf(form, 1);
  if (quantity === null) return { status: "error" };
  return lineCall(
    form,
    async (cartId, lineId, h) =>
      (await medusa().store.cart.updateLineItem(cartId, lineId, { quantity }, {}, h)).cart,
  );
}

export async function removeLine(_prev: LineState, form: FormData): Promise<LineState> {
  return lineCall(
    form,
    async (cartId, lineId, h) =>
      (await medusa().store.cart.deleteLineItem(cartId, lineId, {}, h)).parent,
  );
}

/** Removes every line item in the current cart (T-06 "Clear Cart" action, #908). */
export async function clearCart(): Promise<LineState> {
  const existing = await cartInBrowser();
  if (!existing) return { status: "idle" };
  try {
    const headers = await backendClientHeaders();
    const { cart } = await onOwnCart(existing, headers, (id) =>
      medusa().store.cart.retrieve(id, {}, headers),
    );
    const cartId = cart.id;
    let latest: HttpTypes.StoreCart | undefined = cart;
    const lines = withoutPaymentFee(cart.items).items;
    // A builder package goes as a whole (its lines cannot be removed one by one, issue 594).
    const packages = new Set(lines.map((i) => packageMeta(i.metadata)?.id).filter(Boolean));
    for (const id of packages) {
      await medusa().client.fetch(`/store/carts/${cartId}/packages/${id}`, {
        method: "DELETE",
        headers,
      });
      latest = undefined;
    }
    // The online-payment fee line (issue 494) goes by itself with the first product.
    for (const item of lines.filter((i) => !packageMeta(i.metadata))) {
      latest = (await medusa().store.cart.deleteLineItem(cartId, item.id, {}, headers)).parent;
    }
    if (!latest) latest = (await medusa().store.cart.retrieve(cartId, {}, headers)).cart;
    return { status: "idle", ...(latest ? { cart: toCartView(latest) } : {}) };
  } catch (err) {
    console.error("clear cart failed", err);
    return { status: "error", at: Date.now() };
  } finally {
    // Some lines may be gone even when a later delete failed: re-render either way.
    refresh();
  }
}

type CouponReason =
  "invalid" | "expired" | "minimum" | "notApplicable" | "buyGet" | "login" | "quotation";

/** Why a coupon was not applied; `minimum` (taka) only with "minimum". */
export type CouponState =
  | { status: "idle" }
  | {
      status: "error";
      reason: CouponReason | "rate" | "failed";
      minimum?: number;
      at: number;
    };

const COUPON_REASONS: Record<string, CouponReason> = {
  coupon_invalid: "invalid",
  coupon_expired: "expired",
  coupon_min_spend: "minimum",
  coupon_not_applicable: "notApplicable",
  coupon_buy_get: "buyGet",
  coupon_login: "login",
  coupon_quotation: "quotation",
  coupon_already_applied: "notApplicable",
};

/**
 * POST or DELETE /store/carts/:id/coupon (issue 912). Not through the SDK: its error keeps only
 * the message, and the reason (`code`) and `minimum` of a refused coupon are in the body.
 */
async function couponCall(
  method: "POST" | "DELETE",
  code?: string,
  renewed?: string,
): Promise<CouponState> {
  const failed = (): CouponState => ({ status: "error", reason: "failed", at: Date.now() });
  const cartId = renewed ?? (await cartInBrowser());
  if (!cartId) return failed();
  try {
    const env = serverEnv();
    const res = await fetch(backendUrl(`/store/carts/${encodeURIComponent(cartId)}/coupon`), {
      method,
      cache: "no-store",
      headers: {
        "content-type": "application/json",
        ...(env.MEDUSA_PUBLISHABLE_KEY
          ? { "x-publishable-api-key": env.MEDUSA_PUBLISHABLE_KEY }
          : {}),
        // The shopper's IP: the backend limits wrong codes per shopper, not per server.
        ...(await backendClientHeaders()),
      },
      ...(code === undefined ? {} : { body: JSON.stringify({ code }) }),
    });
    if (res.ok) {
      refresh();
      return { status: "idle" };
    }
    if (res.status === 429) return { status: "error", reason: "rate", at: Date.now() };
    const body = (await res.json().catch(() => null)) as {
      code?: unknown;
      minimum?: unknown;
    } | null;
    if (body?.code === "cart_payment_open" || body?.code === "cart_paying") refresh();
    if (body?.code === "cart_not_yours" && !renewed) {
      const { cart_id } = await renewCart(cartId, await backendClientHeaders());
      return await couponCall(method, code, cart_id);
    }
    const reason = typeof body?.code === "string" ? COUPON_REASONS[body.code] : undefined;
    if (res.status !== 400 || !reason) {
      console.error("coupon call failed", res.status);
      return failed();
    }
    return {
      status: "error",
      reason,
      ...(reason === "minimum" && typeof body?.minimum === "number"
        ? { minimum: body.minimum }
        : {}),
      at: Date.now(),
    };
  } catch (err) {
    console.error("coupon call failed", err);
    return failed();
  }
}

/** Applies the typed code to the cart. The backend decides and computes; nothing else is sent. */
export async function applyCoupon(code: string): Promise<CouponState> {
  const typed = typeof code === "string" ? code.trim() : "";
  if (!typed || typed.length > 64) return { status: "error", reason: "invalid", at: Date.now() };
  return couponCall("POST", typed);
}

export async function removeCoupon(): Promise<CouponState> {
  return couponCall("DELETE");
}
