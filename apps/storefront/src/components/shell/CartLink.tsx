"use client";

import { cx, formatPrice } from "@technova/ui";
import { useEffect, useSyncExternalStore, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { usePathname } from "../../i18n/navigation.ts";
import {
  getCartSummary,
  refreshCartSummary,
  subscribeCartSummary,
} from "../../lib/cart-summary.ts";

/**
 * The header's cart link with the shopper's item count (and, on desktop, the subtotal), issue 724.
 * The server renders the plain link, so cached pages are the same for every visitor; the numbers
 * come from /api/cart/summary after hydration, on each navigation, and straight from the cart
 * actions after an add, quantity change or removal. Needs the "header" cart messages in a
 * NextIntlClientProvider.
 */
export function CartLink({
  href,
  label,
  className,
  badgeClassName,
  showTotal,
  itemsClassName = "text-fg-muted",
  icon,
  children,
  currentPath,
}: {
  href: string;
  /** "Cart", shown to screen readers while the cart is empty or not loaded yet. */
  label: string;
  className: string;
  /** Where the count sits over the icon, and its border colour (the surface behind it). */
  badgeClassName: string;
  /** Desktop: with items, the subtotal over "n items" takes the label's place (45:16821). */
  showTotal?: boolean;
  /** The "n items" line under the subtotal: `text-fg-inverse-muted` on the dark header bar. */
  itemsClassName?: string;
  /** The cart icon, rendered on the server. */
  icon: ReactNode;
  /** The visible label, if any (rendered on the server). */
  children?: ReactNode;
  /** Bottom bar: mark the link aria-current="page" on the cart page (locale-free `path`). */
  currentPath?: string;
}) {
  const t = useTranslations("header");
  const pathname = usePathname();
  useEffect(() => {
    void refreshCartSummary();
  }, [pathname]);
  const cart = useSyncExternalStore(subscribeCartSummary, getCartSummary, () => null);
  const count = cart?.count ?? 0;
  const n = String(count);
  // Two plain messages, not an ICU plural: the client messages are inlined in every page, and
  // "{{" in them trips the unrendered-template checks.
  const form = count === 1 ? "One" : "Many";
  const total = showTotal && cart && count ? cart.subtotal : null;

  return (
    <a
      href={href}
      // "Cart, 3 items". Where the subtotal is shown, the name comes from the content instead
      // ("Cart ৳4,500 3 items"), so it always contains what sighted users read (WCAG 2.5.3).
      aria-label={total !== null ? undefined : count ? t(`cartCount${form}`, { n }) : label}
      aria-current={currentPath && pathname === currentPath ? "page" : undefined}
      className={cx("relative", className)}
    >
      {icon}
      {total !== null ? (
        <span className="flex flex-col">
          <span className="sr-only">{label}</span>
          <span data-testid="cart-total" className="text-body font-semibold tabular-nums">
            {formatPrice(total)}
          </span>
          <span
            data-testid="cart-items"
            className={cx("text-caption tabular-nums", itemsClassName)}
          >
            {t(`cartItems${form}`, { n })}
          </span>
        </span>
      ) : (
        children
      )}
      {count ? (
        <span
          aria-hidden="true"
          data-testid="cart-count"
          // The number is drawn from the attribute, not text, so the link's visible label stays
          // "Cart" and its accessible name ("Cart, 3 items") still contains it (WCAG 2.5.3).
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
