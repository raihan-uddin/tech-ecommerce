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
  icon,
  children,
}: {
  href: string;
  /** "Cart", shown to screen readers while the cart is empty or not loaded yet. */
  label: string;
  className: string;
  /** Where the count sits over the icon. */
  badgeClassName: string;
  /** Desktop: "n items · ৳total" under the label. */
  showTotal?: boolean;
  /** The cart icon, rendered on the server. */
  icon: ReactNode;
  /** The visible label, if any (rendered on the server). */
  children?: ReactNode;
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

  return (
    <a
      href={href}
      // "Cart, 3 items". With the subtotal shown, the visible words ("Cart 3 items · ৳4,500") are
      // the name, so it always contains what sighted users read (WCAG 2.5.3).
      aria-label={showTotal && count ? undefined : count ? t(`cartCount${form}`, { n }) : label}
      className={cx("relative", className)}
    >
      {icon}
      {showTotal ? (
        <span className="flex flex-col">
          {children}
          {cart && count ? (
            <span
              data-testid="cart-total"
              className="text-caption text-fg-inverse-muted tabular-nums"
            >
              {t(`cartItems${form}`, { n })} · {formatPrice(cart.subtotal)}
            </span>
          ) : null}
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
            "absolute flex h-5 min-w-5 items-center justify-center rounded-full bg-brand-primary px-1 text-caption font-semibold text-brand-on-primary tabular-nums after:content-[attr(data-count)]",
            badgeClassName,
          )}
        />
      ) : null}
    </a>
  );
}
