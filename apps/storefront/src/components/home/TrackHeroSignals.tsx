"use client";

import { useEffect } from "react";
import { CONSENT_EVENT } from "../../lib/consent.ts";
import { recordHeroVisit } from "../../lib/hero-signals.ts";

/**
 * Records this page view for the dynamic hero rules (issue 139): the day of the first visit and,
 * on a category page, that category and its parent categories (the newest 10). Only for a visitor who accepted cookies;
 * without consent the record is removed, also when they change their mind on this page. Rendered
 * only while a hero slide has an audience or an alternative.
 */
export function TrackHeroSignals({ categories }: { categories?: string[] }) {
  // The handles as one string: the page sends a new array on every render.
  const key = categories?.join(",");
  useEffect(() => {
    const write = () => {
      try {
        recordHeroVisit(window.localStorage, Date.now(), key ? key.split(",") : undefined);
      } catch {
        // Storage blocked.
      }
    };
    write();
    window.addEventListener(CONSENT_EVENT, write);
    return () => window.removeEventListener(CONSENT_EVENT, write);
  }, [key]);
  return null;
}
