"use client";

import { useEffect } from "react";
import { CONSENT_EVENT, readConsent } from "../../lib/consent.ts";
import { RECENT_COOKIE, recentCookie } from "../../lib/recently-viewed.ts";

function readCookie(name: string): string | undefined {
  for (const part of document.cookie.split(";")) {
    const [k, ...rest] = part.trim().split("=");
    if (k === name) return decodeURIComponent(rest.join("="));
  }
  return undefined;
}

function consented(): boolean {
  try {
    return readConsent(window.localStorage) === "granted";
  } catch {
    // Storage blocked: no choice was saved, so nothing is recorded.
    return false;
  }
}

/**
 * Records a product view in `tn_recent` (max 5 ids) for the empty cart's Recently Viewed row,
 * only for a visitor who accepted cookies (the privacy page promises nothing else without it).
 * Without consent the cookie is removed, also when the visitor changes their mind on this page.
 */
export function TrackRecentView({ productId }: { productId: string }) {
  useEffect(() => {
    const write = () => {
      document.cookie = recentCookie(
        readCookie(RECENT_COOKIE),
        productId,
        consented(),
        window.location.protocol === "https:",
      );
    };
    write();
    window.addEventListener(CONSENT_EVENT, write);
    return () => window.removeEventListener(CONSENT_EVENT, write);
  }, [productId]);
  return null;
}
