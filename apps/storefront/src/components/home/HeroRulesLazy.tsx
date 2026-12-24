"use client";

import dynamic from "next/dynamic";

/**
 * The slider with the dynamic hero rules (issue 139), in a chunk of its own: only a home page
 * whose slides have an audience or an alternative downloads it. Still server-rendered.
 */
export const HeroRulesLazy = dynamic(() => import("./HeroRules.tsx").then((m) => m.HeroRules));
