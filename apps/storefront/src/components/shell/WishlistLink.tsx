"use client";

import { cx } from "@technova/ui";
import { useTranslations } from "next-intl";
import { useEffect, useSyncExternalStore, type ReactNode } from "react";
import { usePathname } from "../../i18n/navigation.ts";
import {
  getWishlist,
  refreshWishlistIfNeeded,
  subscribeWishlist,
} from "../../lib/wishlist-store.ts";

/**
 * The header's wishlist link with the number of saved products (issue 196; Header actions
 * 45:16779). Like CartLink, the server renders the plain link and the count comes after
 * hydration. On a navigation the backend is asked only after a sign-in or with a guest list to
 * merge (`refreshWishlistIfNeeded`); otherwise the hearts publish their changes straight away. Needs the "header" messages in a NextIntlClientProvider.
 */
export function WishlistLink({
  href,
  className,
  badgeClassName,
  icon,
}: {
  href: string;
  className: string;
  /** Where the count sits over the icon, and its border colour (the surface behind it). */
  badgeClassName: string;
  icon: ReactNode;
}) {
  const t = useTranslations("header");
  const pathname = usePathname();
  useEffect(() => {
    void refreshWishlistIfNeeded();
  }, [pathname]);
  const count = useSyncExternalStore(subscribeWishlist, getWishlist, () => null)?.length ?? 0;
  const n = String(count);
  return (
    <a
      href={href}
      aria-label={
        count ? t(count === 1 ? "wishlistCountOne" : "wishlistCountMany", { n }) : t("wishlist")
      }
      className={cx("relative", className)}
    >
      {icon}
      {count ? (
        <span
          aria-hidden="true"
          data-testid="wishlist-count"
          data-count={count > 99 ? "99+" : count}
          className={cx(
            "absolute flex h-4.5 min-w-4.5 large-text:h-auto large-text:text-capped items-center justify-center rounded-full border-2 bg-brand-highlight px-0.5 text-micro font-semibold text-brand-on-highlight tabular-nums after:content-[attr(data-count)]",
            badgeClassName,
          )}
        />
      ) : null}
    </a>
  );
}
