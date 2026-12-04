// The header's view of the shopper's cart (issue 724): units and subtotal, kept in the browser.
// The server renders no cart numbers (cached pages are the same for every visitor); CartLink asks
// GET /api/cart/summary after hydration and on every navigation, and the places that change the
// cart (add, quantity, remove) publish the new cart here at once, without a request.

export interface CartSummary {
  count: number;
  subtotal: number;
}

export const CART_CHANGED = "tn-cart";

let current: CartSummary | null = null;

export const getCartSummary = () => current;

export const subscribeCartSummary = (onChange: () => void) => {
  window.addEventListener(CART_CHANGED, onChange);
  return () => window.removeEventListener(CART_CHANGED, onChange);
};

/** Keeps the old object when nothing changed, so subscribers do not re-render for nothing. */
function apply(next: CartSummary) {
  if (current && current.count === next.count && current.subtotal === next.subtotal) return;
  current = { count: next.count, subtotal: next.subtotal };
  window.dispatchEvent(new Event(CART_CHANGED));
}

let published = 0;

/** A cart change the shopper just made (the server action returned the new cart). */
export function publishCart(next: CartSummary) {
  published++;
  apply(next);
}

export async function refreshCartSummary(): Promise<void> {
  const before = published;
  try {
    const res = await fetch("/api/cart/summary", { cache: "no-store" });
    if (!res.ok) return;
    const data = (await res.json()) as Partial<CartSummary>;
    // A change published while this request was in flight is newer than its answer.
    if (
      published === before &&
      typeof data.count === "number" &&
      typeof data.subtotal === "number"
    ) {
      apply({ count: data.count, subtotal: data.subtotal });
    }
  } catch {
    // Offline or backend down: the header shows no count.
  }
}
