"use client";

import { Button } from "@technova/ui";
import { useActionState, useState } from "react";
import { addWishlistToCart, type WishlistCartState } from "../../lib/actions/cart.ts";
import { safeAction } from "../../lib/safe-action.ts";
import { CartDrawer } from "../cart/CartDrawer.tsx";

export interface WishlistActionsLabels {
  share: string;
  /** The shared text's heading, e.g. "My wishlist". */
  shareTitle: string;
  copied: string;
  shareError: string;
  addAll: string;
  /** "1 item added to your cart" and "{count} items added to your cart". */
  addedOne: string;
  addedMany: string;
  /** "Not added (out of stock or call for price): {names}" with `{names}` left to fill. */
  skipped: string;
  /** Nothing could be added; `{names}` left to fill. */
  none: string;
  error: string;
}

/**
 * The wishlist's Share List and Add All to Cart (issue 196, F-29 252:51821).
 *
 * Share List shares the saved products as plain text (each name with its product link) through
 * the phone's share sheet, or copies that text where there is none. Nothing is published: there
 * is no public wishlist page, so the list is only what the customer chooses to send.
 *
 * Add All to Cart adds every product that can be bought now (the server reads the list again and
 * decides, `addWishlistToCart`), opens the cart drawer, and names what it left out.
 */
export function WishlistActions({
  locale,
  items,
  labels,
}: {
  locale: string;
  /** The saved products in the order shown: name and absolute product URL. */
  items: readonly { title: string; url: string }[];
  labels: WishlistActionsLabels;
}) {
  const [state, action, pending] = useActionState<WishlistCartState, FormData>(
    safeAction(addWishlistToCart, () => ({ status: "error" })),
    {
      status: "idle",
    },
  );
  const [shareNote, setShareNote] = useState("");

  async function share() {
    const text = [labels.shareTitle, ...items.map((i) => `• ${i.title}: ${i.url}`)].join("\n");
    try {
      if (typeof navigator.share === "function") {
        await navigator.share({ title: labels.shareTitle, text });
        setShareNote("");
      } else {
        await navigator.clipboard.writeText(text);
        setShareNote(labels.copied);
      }
    } catch (err) {
      // Closing the share sheet is not an error.
      if (err instanceof DOMException && err.name === "AbortError") return;
      setShareNote(labels.shareError);
    }
  }

  const names = (list: readonly string[]) => list.join(", ");
  const message =
    state.status === "added"
      ? [
          (state.added === 1 ? labels.addedOne : labels.addedMany).replace(
            "{count}",
            String(state.added),
          ),
          state.skipped.length ? labels.skipped.replace("{names}", names(state.skipped)) : "",
        ]
          .filter(Boolean)
          .join(" ")
      : state.status === "none"
        ? labels.none.replace("{names}", names(state.skipped))
        : state.status === "error"
          ? labels.error
          : "";

  return (
    <div className="flex flex-col items-stretch gap-2 md:items-end">
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="secondary" onClick={share} data-testid="wishlist-share">
          {labels.share}
        </Button>
        <form action={action}>
          <input type="hidden" name="locale" value={locale} />
          <Button type="submit" loading={pending} data-testid="wishlist-add-all">
            {labels.addAll}
          </Button>
        </form>
      </div>
      <p
        role="status"
        data-testid="wishlist-actions-status"
        className="text-caption text-fg-secondary empty:hidden md:text-end"
      >
        {message || shareNote}
      </p>
      <CartDrawer state={state.status === "added" ? state : { status: "idle" }} />
    </div>
  );
}
