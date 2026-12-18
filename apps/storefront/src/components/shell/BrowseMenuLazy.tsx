"use client";

import dynamic from "next/dynamic";

/**
 * The Browse menu's script (header V1, issue 363) in a chunk of its own, like hero A's slider: a
 * page with the v2 header never downloads it. It renders nothing, so it is not server-rendered.
 */
export const BrowseMenuLazy = dynamic(() => import("./BrowseMenu.tsx").then((m) => m.BrowseMenu), {
  ssr: false,
});
