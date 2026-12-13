"use client";

import type { AnchorHTMLAttributes } from "react";
import { useListingPush } from "./useListingNav.ts";

/**
 * A link to another state of the same listing (an applied-filter chip, Clear all): a normal
 * `<a href>` without JS, a client-side navigation that keeps the scroll position with it.
 */
export function ListingLink({
  href,
  onClick,
  ...rest
}: AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) {
  const push = useListingPush();
  return (
    <a
      href={href}
      onClick={(e) => {
        onClick?.(e);
        // New tab, download and other modified clicks keep their default.
        if (
          e.defaultPrevented ||
          e.button !== 0 ||
          e.metaKey ||
          e.ctrlKey ||
          e.shiftKey ||
          e.altKey
        )
          return;
        e.preventDefault();
        push(href);
      }}
      {...rest}
    />
  );
}
