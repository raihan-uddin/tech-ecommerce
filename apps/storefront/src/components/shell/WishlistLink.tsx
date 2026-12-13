"use client";

import { cx } from "@technova/ui";
import { useTranslations } from "next-intl";
import { useEffect, useSyncExternalStore, type ReactNode } from "react";
import { usePathname } from "../../i18n/navigation.ts";
import { getWishlist, refreshWishlist, subscribeWishlist } from "../../lib/wishlist-store.ts";

/**
 * The header's wishlist link with the number of saved products (issue 196; Header actions
 * 45:16779). Like CartLink: the server renders the plain link, the count comes after hydration
 * and on each navigation (which also merges a guest list into the account after sign-in), and
 * straight from the hearts after a tap. Needs the "header" messages in a NextIntlClientProvider.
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
    void refreshWishlist();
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
            "absolute flex h-4.5 min-w-4.5 items-center justify-center rounded-full border-2 bg-brand-highlight px-0.5 text-micro font-semibold text-brand-on-highlight tabular-nums after:content-[attr(data-count)]",
            badgeClassName,
          )}
        />
      ) : null}
    </a>
  );
}
