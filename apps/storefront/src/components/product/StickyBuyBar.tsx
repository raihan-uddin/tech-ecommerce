"use client";

import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";

/** What the bar shows next to its actions: the product's photo (decorative) and name. */
export interface StickyProduct {
  thumb: ReactNode;
  title: string;
}

/**
 * Sticky buy bar (F-03b 252:43466; issue 176): shown from tablet up once the buy box (`anchor`)
 * has scrolled out above the viewport, and hidden again when the end of the footer comes into
 * view, so it never covers it. Phones have their own always-on bar (TM-03 198:11080).
 * Not rendered until needed: no hidden controls in the tab order.
 */
export function StickyBuyBar({
  anchor,
  product,
  desktopOnly = false,
  children,
}: {
  anchor: RefObject<HTMLElement | null>;
  product: StickyProduct;
  /** Not on tablets: the out-of-stock page has its own always-on bar there (S-07). */
  desktopOnly?: boolean;
  /** Price and actions, on the right. */
  children: ReactNode;
}) {
  const [stuck, setStuck] = useState(false);
  useEffect(() => {
    const box = anchor.current;
    if (!box) return;
    // The last block of the footer is what the bar would cover at the end of the page.
    const footer = document.querySelector("footer > :last-child");
    let past = false;
    let end = false;
    const io = new IntersectionObserver((entries) => {
      for (const e of entries) {
        if (e.target === box) past = !e.isIntersecting && e.boundingClientRect.bottom <= 0;
        else end = e.isIntersecting;
      }
      setStuck(past && !end);
    });
    io.observe(box);
    if (footer) io.observe(footer);
    return () => io.disconnect();
  }, [anchor]);

  if (!stuck) return null;
  return (
    <div
      data-sticky-buy
      className={`fixed inset-x-0 bottom-0 z-30 hidden bg-surface-card shadow-sticky ${desktopOnly ? "lg:block" : "md:block"}`}
    >
      <div className="mx-auto flex h-18 max-w-page items-center gap-4 px-gutter">
        {product.thumb}
        {/* Product text stays English on /bn at launch (HANDOFF §2). */}
        <p lang="en" className="min-w-0 flex-1 truncate text-body font-semibold text-fg-primary">
          {product.title}
        </p>
        {children}
      </div>
    </div>
  );
}

/**
 * Client wrapper around a server-rendered buy box (e.g. call-for-price) so `StickyBuyBar` can
 * observe when it scrolls out of view (issue 906).
 */
export function StickyAnchor({
  product,
  desktopOnly = false,
  className,
  bar,
  children,
}: {
  product: StickyProduct;
  desktopOnly?: boolean;
  className?: string;
  /** Content rendered on the right of the sticky bar; omit to disable the bar. */
  bar?: ReactNode;
  children: ReactNode;
}) {
  const anchor = useRef<HTMLDivElement>(null);
  return (
    <>
      <div ref={anchor} className={className}>
        {children}
      </div>
      {bar ? (
        <StickyBuyBar anchor={anchor} product={product} desktopOnly={desktopOnly}>
          {bar}
        </StickyBuyBar>
      ) : null}
    </>
  );
}
