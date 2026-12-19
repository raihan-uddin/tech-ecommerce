"use client";

import dynamic from "next/dynamic";

/**
 * Quick view (issue 177) in a chunk of its own, like hero A's slider: only listings that show it
 * download it; ProductGrid on the home page and elsewhere imports it but never renders it there
 * (issue 1449). Still server-rendered, and preloaded with the page that uses it.
 */
export const QuickViewLazy = dynamic(() => import("./QuickView.tsx").then((m) => m.QuickView));
