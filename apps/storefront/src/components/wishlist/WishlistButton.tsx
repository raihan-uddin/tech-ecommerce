"use client";

import { cx, IconButton, useOptionalToast } from "@technova/ui";
import { IconHeart } from "@technova/ui/icons";
import { useRouter } from "next/navigation";
import { useEffect, useState, useSyncExternalStore } from "react";
import {
  getWishlist,
  refreshWishlist,
  subscribeWishlist,
  toggleWishlist,
} from "../../lib/wishlist-store.ts";

export interface WishlistLabels {
  /** Icon variant: "Save {title} to wishlist", filled. A toggle: saved reads as pressed. */
  save: string;
  full: string;
  error: string;
  /** The session ended: "Sign in to change your wishlist." */
  signIn: string;
  /** Link variant: its text ("Add to Wishlist"); saved shows as pressed with a filled heart. */
  text?: string;
}

const focus =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";

/**
 * The heart (issue 196): saves or removes one variant for this shopper (a guest's list stays in
 * the browser, a customer's in the account; lib/wishlist-store.ts). `icon`: the 40 px square of
 * product cards (F-29 252:51821); `link`: the buy box's "Add to Wishlist" (T-03 198:3457).
 * The server renders it unsaved (cached pages); the state comes after hydration.
 * `onWishlistPage`: every product there is saved, so the heart says so from the start, and the page
 * reloads its list after a removal.
 */
export function WishlistButton({
  variantId,
  labels,
  variant = "icon",
  onWishlistPage = false,
  className,
}: {
  variantId: string;
  labels: WishlistLabels;
  variant?: "icon" | "link";
  onWishlistPage?: boolean;
  className?: string;
}) {
  const list = useSyncExternalStore(subscribeWishlist, getWishlist, () => null);
  const saved = list?.includes(variantId) ?? onWishlistPage;
  const [busy, setBusy] = useState(false);
  const toast = useOptionalToast();
  const router = useRouter();

  useEffect(() => {
    if (getWishlist() === null) void refreshWishlist();
  }, []);

  async function onClick() {
    if (busy) return;
    setBusy(true);
    const outcome = await toggleWishlist(variantId, saved);
    setBusy(false);
    if (outcome === "full" || outcome === "error" || outcome === "signin") {
      const message = { full: labels.full, error: labels.error, signin: labels.signIn }[outcome];
      // A toast keeps its message on one line, which cut this one off on a phone (issue 2113).
      toast?.({ variant: "error", message: <span className="whitespace-normal">{message}</span> });
    } else if (outcome === "removed" && onWishlistPage) {
      router.refresh();
    }
  }

  const icon = (
    <IconHeart size={variant === "icon" ? 18 : 16} fill={saved ? "currentColor" : "none"} />
  );
  if (variant === "icon") {
    return (
      <IconButton
        label={labels.save}
        icon={icon}
        pressed={saved}
        aria-busy={busy || undefined}
        onClick={onClick}
        data-testid="wishlist-toggle"
        className={className}
      />
    );
  }
  return (
    <button
      type="button"
      aria-pressed={saved}
      aria-busy={busy || undefined}
      onClick={onClick}
      data-testid="wishlist-toggle"
      className={cx(
        "tap-target flex w-fit items-center gap-1.5 rounded-xs text-body font-medium text-fg-secondary hover:text-fg-primary aria-pressed:text-status-danger-text",
        focus,
        className,
      )}
    >
      {icon}
      {labels.text}
    </button>
  );
}
