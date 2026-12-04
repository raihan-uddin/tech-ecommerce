"use client";

import { useEffect } from "react";
import { publishCart } from "../../lib/cart-summary.ts";

/**
 * On the cart page, which renders this shopper's own cart on every request: gives the header the
 * same count and subtotal, so it is right after the last line is removed, a stock change or a
 * reload (issue 724).
 */
export function CartSummarySync({ count, subtotal }: { count: number; subtotal: number }) {
  useEffect(() => {
    publishCart({ count, subtotal });
  }, [count, subtotal]);
  return null;
}
