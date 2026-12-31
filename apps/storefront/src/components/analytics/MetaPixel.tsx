"use client";

import { useEffect } from "react";
import { siteBrowser as site } from "../../lib/site-browser.ts";
import { mountPixel } from "./meta-loader.ts";

/**
 * The Meta Pixel (issue 558), rendered by the layouts only when the shop saved a pixel id. The
 * server HTML holds nothing of it (cached pages stay the same for everyone, ADR 0006): the script
 * is added in the browser, and only after the visitor accepted a banner that named Meta, on a
 * production domain, on a page whose address and referrer say nothing about the shopper
 * (isPixelAddress: not search, checkout, account, tracking or shared packages). Reject (or Cookie
 * settings → Reject later) pauses the pixel and removes its cookies.
 *
 * Page views: one `PageView` per path, sent here; the pixel's own history listener is off, as it
 * would report every address. `autoConfig` is off too, so the pixel reads no buttons, forms or page
 * metadata: only the events the shop sends (meta.ts) go out.
 */
export function MetaPixel({ pixelId, serverEvents }: { pixelId: string; serverEvents: boolean }) {
  useEffect(
    () => mountPixel({ pixelId, serverEvents, domains: site.domains }),
    [pixelId, serverEvents],
  );
  return null;
}
