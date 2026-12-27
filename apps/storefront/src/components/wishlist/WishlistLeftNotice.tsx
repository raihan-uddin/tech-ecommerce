"use client";

import { useOptionalToast } from "@technova/ui";
import { useTranslations } from "next-intl";
import { useEffect } from "react";
import { WISHLIST_LEFT } from "../../lib/wishlist-store.ts";

/**
 * Says, once, that products saved before sign-in found no room on the account's list (issue
 * 2113). They stay in the browser and are added later (lib/wishlist-store.ts). Needs the
 * "header" messages and the toast provider.
 */
export function WishlistLeftNotice() {
  const toast = useOptionalToast();
  const t = useTranslations("header");
  useEffect(() => {
    if (!toast) return;
    const left = (e: Event) => {
      const count = (e as CustomEvent<number>).detail;
      toast({
        variant: "info",
        // A toast keeps its message on one line; this one must be read whole on a phone.
        message: (
          <span className="whitespace-normal">
            {t("wishlistMergeFull", { count, n: String(count) })}
          </span>
        ),
        duration: 10_000,
      });
    };
    window.addEventListener(WISHLIST_LEFT, left);
    return () => window.removeEventListener(WISHLIST_LEFT, left);
  }, [toast, t]);
  return null;
}
