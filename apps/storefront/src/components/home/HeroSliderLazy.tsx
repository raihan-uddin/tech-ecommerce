"use client";

import dynamic from "next/dynamic";

/**
 * Hero A's slide tabs in a chunk of their own (issue 138): a page that shows hero B or C never
 * downloads them. Still server-rendered, and the chunk is preloaded with the page that uses it.
 */
export const HeroSliderLazy = dynamic(() => import("./HeroSlider.tsx").then((m) => m.HeroSlider));
