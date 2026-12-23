"use client";

import { cx, useOptionalToast } from "@technova/ui";
import { IconHeart } from "@technova/ui/icons";
import { useEffect, useState, useSyncExternalStore } from "react";
import { removeLine } from "../../lib/actions/cart.ts";
import { publishCart } from "../../lib/cart-summary.ts";
import { moveMessage, moveToWishlist } from "../../lib/cart-wishlist.ts";
import {
  getWishlist,
  saveToWishlist,
  subscribeWishlist,
  refreshWishlist,
} from "../../lib/wishlist-store.ts";
import { PendingSubmit } from "../account/PendingSubmit.tsx";
import { useCartPending } from "./CartPending.tsx";

export interface MoveToWishlistLabels {
  /** "Move to wishlist". */
  text: string;
  /** "Move {title} to wishlist", the button's accessible name. */
  accessible: string;
  moved: string;
  full: string;
  /** Saved, but the line could not be removed from the cart. */
  kept: string;
  error: string;
}

/**
 * "Move to wishlist" under a cart line (issue 912): one action adds the product to the wishlist
 * (a guest's list stays in the browser, a customer's in the account; lib/wishlist-store.ts) and
 * removes the line from the cart. It is a form with the shared PendingSubmit, so a double click
 * acts once.
 */
export function MoveToWishlist({
  lineId,
  variantId,
  labels,
  className,
}: {
  lineId: string;
  variantId: string;
  labels: MoveToWishlistLabels;
  className?: string;
}) {
  const [error, setError] = useState<string | null>(null);
  const [moving, setMoving] = useState(false);
  const toast = useOptionalToast();
  // Checkout waits while the line is moving (as the other line actions do, #758).
  useCartPending(moving);

  async function action() {
    setError(null);
    setMoving(true);
    const outcome = await moveToWishlist({
      save: () => saveToWishlist(variantId),
      remove: () => {
        const fd = new FormData();
        fd.set("line_id", lineId);
        return removeLine({ status: "idle" }, fd);
      },
    });
    setMoving(false);
    if (outcome.status === "moved") {
      if (outcome.cart) publishCart(outcome.cart);
      toast?.({ variant: "success", tone: "dark", message: labels.moved });
    } else {
      setError(moveMessage(outcome.status, labels));
    }
  }

  return (
    <form action={action} className={cx("flex flex-col max-md:mb-3", className)}>
      <PendingSubmit
        variant="ghost"
        size="md"
        aria-label={labels.accessible}
        data-testid="move-to-wishlist"
        className="w-fit"
      >
        <IconHeart size={14} />
        {labels.text}
      </PendingSubmit>
      <p role="status" className="text-caption text-status-danger-text empty:hidden">
        {error}
      </p>
    </form>
  );
}

/**
 * "View Wishlist (n)" link of the cart (issue 912): the number of saved products, which arrives
 * after hydration (the page is rendered without it). Hidden while the list is empty.
 */
export function ViewWishlistLink({
  href,
  label,
}: {
  href: string;
  /** With `{n}` for the count, e.g. "View Wishlist ({n})". */
  label: string;
}) {
  const list = useSyncExternalStore(subscribeWishlist, getWishlist, () => null);
  useEffect(() => {
    if (getWishlist() === null) void refreshWishlist();
  }, []);
  const count = list?.length ?? 0;
  if (!count) return null;
  return (
    <a
      href={href}
      data-testid="view-wishlist"
      className="tap-target inline-flex items-center gap-1.5 text-body font-semibold text-brand-primary-text hover:underline focus-visible:outline-2 focus-visible:outline-focus-ring"
    >
      <IconHeart size={16} />
      {label.replace("{n}", String(count))}
    </a>
  );
}
