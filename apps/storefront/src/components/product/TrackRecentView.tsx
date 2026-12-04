"use client";

import { useEffect } from "react";
import { parseRecentIds, pushRecentId, RECENT_COOKIE } from "../../lib/recently-viewed.ts";

const THIRTY_DAYS = 60 * 60 * 24 * 30;

function readCookie(name: string): string | undefined {
  for (const part of document.cookie.split(";")) {
    const [k, ...rest] = part.trim().split("=");
    if (k === name) return decodeURIComponent(rest.join("="));
  }
  return undefined;
}

/** Records a product view in `tn_recent` (max 5 ids) for the empty cart's Recently Viewed row. */
export function TrackRecentView({ productId }: { productId: string }) {
  useEffect(() => {
    const next = pushRecentId(parseRecentIds(readCookie(RECENT_COOKIE)), productId);
    document.cookie = `${RECENT_COOKIE}=${encodeURIComponent(next.join(","))}; Path=/; Max-Age=${THIRTY_DAYS}; SameSite=Lax`;
  }, [productId]);
  return null;
}
