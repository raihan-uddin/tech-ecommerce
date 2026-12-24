import { paymentFee } from "@technova/clients/payment-fee";
import { seenInstallations } from "./builder/cart-package.ts";
import type { CartView } from "./cart-view.ts";

// Today's price at checkout (issue 1814): what the page showed is sent with the form and compared
// with the cart the order would be placed from. Pure: shared by the form and the server action.

/** What the checkout page showed when "Place order" was pressed (one hidden field, JSON). */
export interface SeenPrices {
  /** Items after any coupon. */
  items_total: number;
  /** Unit price per cart line. */
  lines: Record<string, number>;
  /** The delivery or pickup option whose charge was on screen; null while none was. */
  option: string | null;
  delivery: number | null;
  payment: string | null;
  total: number;
  /**
   * The installation amount shown per builder package (issue 2106), null when none was. Paid
   * when installed and in no total: a change is confirmed all the same.
   */
  installations?: Record<string, number | null>;
}

/** A package whose installation amount is another one now. */
export interface InstallationChange {
  label: { en: string; bn: string };
  /** Absent: the page showed none (a cart from before the amount was kept). */
  from?: number | null;
  /** null: no amount now; `mode` says why ("survey": quoted after one, else by phone). */
  to: number | null;
  mode: string;
}

export interface PriceChange {
  title: string;
  from: number;
  to: number;
}

export interface PriceChanges {
  lines: PriceChange[];
  /** The delivery charge, only when the page had shown one for the same choice. */
  delivery?: { from: number; to: number };
  /** The coupon that no longer applies. */
  coupon?: string;
  /** Not part of any total here. */
  installations?: InstallationChange[];
  /** The total the page had shown; absent when it was without a delivery charge. */
  was?: number;
  /** Only good news: nothing costs more, and the whole is less. */
  lower: boolean;
}

const isAmount = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n);
const isInstallations = (v: unknown): v is Record<string, number | null> =>
  !!v &&
  typeof v === "object" &&
  !Array.isArray(v) &&
  Object.values(v).every((n) => n === null || isAmount(n));

/** The hidden field, or null when it is missing or broken (a page opened before a release). */
export function parseSeen(raw: unknown): SeenPrices | null {
  if (typeof raw !== "string") return null;
  try {
    const v = JSON.parse(raw) as Partial<SeenPrices> | null;
    if (!v || !isAmount(v.items_total) || !isAmount(v.total)) return null;
    if (!v.lines || typeof v.lines !== "object" || Array.isArray(v.lines)) return null;
    if (!Object.values(v.lines).every(isAmount)) return null;
    return {
      items_total: v.items_total,
      lines: v.lines,
      total: v.total,
      option: typeof v.option === "string" ? v.option : null,
      delivery: isAmount(v.delivery) ? v.delivery : null,
      payment: typeof v.payment === "string" ? v.payment : null,
      ...(isInstallations(v.installations) && { installations: v.installations }),
    };
  } catch {
    return null;
  }
}

/** The backend's 409 `price_changed` (POST /store/carts/:id/prices). */
export interface PriceAnswer {
  changes: PriceChange[];
  items_total: { from: number; to: number };
  coupon_removed?: string;
  installations?: (InstallationChange & { package_id: string })[];
}

/** The cart with the shopper's choices on it, as the order would be placed from it. */
export interface PricesNow {
  cart: CartView;
  option: string;
  payment: string;
  feePercent: number;
}

/**
 * What a notice shows, and so what the page says it showed when the shopper confirms it with the
 * same choices: a notice never comes twice with the same figures.
 */
export function shownNow({ cart, option, payment, feePercent }: PricesNow) {
  const delivery = cart.shipping ?? 0;
  return {
    items_total: cart.subtotal,
    lines: Object.fromEntries(cart.items.map((i) => [i.id, i.unitPrice])),
    option,
    delivery,
    payment,
    total: cart.subtotal + delivery + paymentFee(cart.subtotal + delivery, feePercent),
    installations: seenInstallations(cart.items),
  } satisfies SeenPrices;
}

/**
 * What differs between the page and the cart as it is now, or null when the shopper has seen
 * everything they will pay. A charge the page did not show yet (the district was chosen in the
 * same step) is no change. Without `seen` the backend's own comparison (`answer`) counts.
 */
export function priceChanges(
  seen: SeenPrices | null,
  answer: PriceAnswer | null,
  now: PricesNow,
): PriceChanges | null {
  const { cart } = now;
  const { total, delivery } = shownNow(now);
  const lines = seen
    ? cart.items.flatMap((i): PriceChange[] => {
        const from = Object.hasOwn(seen.lines, i.id) ? seen.lines[i.id] : undefined;
        return from === undefined || from === i.unitPrice
          ? []
          : [{ title: i.title, from, to: i.unitPrice }];
      })
    : (answer?.changes ?? []).map(({ title, from, to }) => ({ title, from, to }));
  const itemsBefore = seen?.items_total ?? answer?.items_total.from ?? cart.subtotal;
  const shown = seen && seen.option === now.option && seen.delivery !== null ? seen : null;
  const charge =
    shown && shown.delivery !== delivery ? { from: shown.delivery!, to: delivery } : undefined;
  const was = shown && shown.payment === now.payment ? shown.total : undefined;
  const coupon = answer?.coupon_removed;
  // The page's own word when it sent one, else the backend's comparison with the stored amount.
  const told = seen?.installations;
  const installations: InstallationChange[] = told
    ? [...new Map(cart.items.flatMap((i) => (i.pkg ? [[i.pkg.id, i.pkg] as const] : [])))].flatMap(
        ([id, pkg]): InstallationChange[] => {
          const to = pkg.installAmount ?? null;
          const from = Object.hasOwn(told, id) ? told[id] : undefined;
          return from === undefined || from === to
            ? []
            : [{ label: pkg.label, from, to, mode: pkg.install }];
        },
      )
    : (answer?.installations ?? []).map(({ label, from, to, mode }) => ({
        label,
        ...(from !== undefined && { from }),
        to,
        mode,
      }));

  const changed =
    lines.length > 0 ||
    itemsBefore !== cart.subtotal ||
    !!charge ||
    !!coupon ||
    installations.length > 0 ||
    (was !== undefined && was !== total);
  if (!changed) return null;
  return {
    lines,
    ...(charge && { delivery: charge }),
    ...(coupon && { coupon }),
    ...(installations.length && { installations }),
    ...(was !== undefined && was !== total && { was }),
    lower:
      !coupon &&
      installations.every((c) => c.to !== null && typeof c.from === "number" && c.to < c.from) &&
      lines.every((l) => l.to < l.from) &&
      (!charge || charge.to < charge.from) &&
      cart.subtotal <= itemsBefore &&
      (was === undefined || total < was),
  };
}
