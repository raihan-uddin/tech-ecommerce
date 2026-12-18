"use client";

import dynamic from "next/dynamic";

/**
 * The sale bar's clock (home layout C, issue 362) in a chunk of its own, like the V1 Browse menu:
 * a page without a sale bar never downloads it. Still server-rendered ("--" until the browser
 * knows the time), and the chunk is preloaded with the page that shows the bar.
 */
export const SaleBarClockLazy = dynamic(() =>
  import("./SaleBarClock.tsx").then((m) => m.SaleBarClock),
);
