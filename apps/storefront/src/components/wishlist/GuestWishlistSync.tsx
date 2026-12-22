"use client";

import { usePathname, useRouter } from "next/navigation";
import { useEffect, useSyncExternalStore, type ReactNode } from "react";
import { guestWishlistPath } from "../../lib/wishlist.ts";
import { getWishlist, refreshWishlist, subscribeWishlist } from "../../lib/wishlist-store.ts";

/**
 * A guest's wishlist page (issue 1555): the list lives in the browser, the cards are rendered on
 * the server from `?v=`. This keeps the address in step with the browser's list (first visit,
 * a heart removed on the page) and shows `empty` once the list is empty.
 */
export function GuestWishlistSync({
  shown,
  empty,
  children,
}: {
  /** The variant ids the server rendered (`?v=`). */
  shown: readonly string[];
  /** Shown when the browser's list is empty. */
  empty: ReactNode;
  children: ReactNode;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const list = useSyncExternalStore(subscribeWishlist, getWishlist, () => null);
  const listKey = list?.join(",") ?? null;
  const shownKey = shown.join(",");

  useEffect(() => {
    if (getWishlist() === null) void refreshWishlist();
  }, []);

  useEffect(() => {
    if (listKey === null || listKey === shownKey) return;
    router.replace(guestWishlistPath(pathname, listKey ? listKey.split(",") : []), {
      scroll: false,
    });
  }, [listKey, shownKey, pathname, router]);

  if (list !== null && list.length === 0) return empty;
  return shown.length ? children : null;
}
