import type { CartView } from "./cart-view.ts";

// "Move to wishlist" on a cart line (issue 912): save the product, then take the line out of the
// cart. The order matters: a line is never removed unless the product is safely on the list, so
// a full list or a failure loses nothing.

export type MoveOutcome =
  | { status: "moved"; cart?: CartView }
  /** The wishlist refused or failed: the line stays in the cart. */
  | { status: "full" | "error" }
  /** Saved, but the line could not be removed: it is in both places. */
  | { status: "kept" };

export async function moveToWishlist(deps: {
  save: () => Promise<"saved" | "full" | "error">;
  remove: () => Promise<{ status: "idle" | "error" | "stock"; cart?: CartView }>;
}): Promise<MoveOutcome> {
  let saved: "saved" | "full" | "error";
  try {
    saved = await deps.save();
  } catch {
    return { status: "error" };
  }
  if (saved !== "saved") return { status: saved };
  try {
    const removed = await deps.remove();
    if (removed.status !== "idle") return { status: "kept" };
    return { status: "moved", ...(removed.cart ? { cart: removed.cart } : {}) };
  } catch {
    return { status: "kept" };
  }
}
