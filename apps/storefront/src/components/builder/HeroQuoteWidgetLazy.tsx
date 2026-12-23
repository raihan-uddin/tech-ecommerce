"use client";

import dynamic from "next/dynamic";

/**
 * Hero C's Quick quote in a chunk of its own (epic 353), like hero A's slider: a page that shows
 * hero A or B never downloads it. Still server-rendered, and the chunk is preloaded with the page
 * that uses it.
 */
export const HeroQuoteWidgetLazy = dynamic(() =>
  import("./HeroQuoteWidget.tsx").then((m) => m.HeroQuoteWidget),
);
