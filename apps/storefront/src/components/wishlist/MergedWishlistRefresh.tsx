"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useSyncExternalStore } from "react";
import { getWishlist, subscribeWishlist } from "../../lib/wishlist-store.ts";

/**
 * The account's wishlist page right after signing in (issue 2113): the server rendered the
 * account's list before the browser gave it what was saved as a guest (lib/wishlist-store.ts
 * `refreshWishlist`). Once the browser's list holds a product this page was rendered without,
 * the page is asked for again, once per such list.
 */
export function MergedWishlistRefresh({ shown }: { shown: readonly string[] }) {
  const router = useRouter();
  const list = useSyncExternalStore(subscribeWishlist, getWishlist, () => null);
  const asked = useRef<string | null>(null);
  const missing = list?.filter((id) => !shown.includes(id)).join(",") ?? "";
  useEffect(() => {
    if (!missing || asked.current === missing) return;
    asked.current = missing;
    router.refresh();
  }, [missing, router]);
  return null;
}
