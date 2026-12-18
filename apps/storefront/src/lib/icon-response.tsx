import "server-only";
import { createHash } from "node:crypto";
import type { LogoAsset } from "@technova/ui";
import { unstable_cache } from "next/cache";
import { ImageResponse } from "next/og";
import { themeColor } from "./brand-image.ts";
import { tags } from "./data/tags.ts";
import { cachedMarkImageSrc, publishedMark, publishedPalette } from "./theme-icons.ts";
import { MASKABLE_ICON } from "./web-manifest.ts";

// The shop's icons as PNG responses (issues 705, 1263, 1423): the favicon, the apple-touch icon
// and the web-manifest icons, drawn from the published square mark, else the client's
// favicon.svg. Each icon is drawn once per mark and kept (`settings` tag, so a publish draws it
// again), then served as plain bytes the browser and Cloudflare may cache: a publish purges the
// whole shop host at the edge, and the page links carry the mark's `?v=` version. The query string
// is never part of the cache key, so `?v=<anything>` cannot make the server draw again.

export type IconKind = "favicon" | "apple" | "192" | "512" | "maskable";

/** Browsers an hour, Cloudflare a day (a publish purges it), stale while it refreshes. */
export const ICON_CACHE_CONTROL =
  "public, max-age=3600, s-maxage=86400, stale-while-revalidate=86400";

const card = (size: number, mark: number, src: string, palette: string) => (
  <div
    style={{
      display: "flex",
      width: "100%",
      height: "100%",
      alignItems: "center",
      justifyContent: "center",
      background: themeColor("surface-card", "light", palette),
    }}
  >
    <img src={src} width={size * mark} height={size * mark} alt="" />
  </div>
);

/**
 * maskable-512.png (issue 1263): brand colour full bleed so Android can crop it to any shape, and
 * a card-coloured disc filling the 80% safe zone so the mark keeps its contrast on any brand colour.
 */
const maskable = (size: number, src: string, palette: string) => {
  const safeZone = size * 0.8;
  return (
    <div
      style={{
        display: "flex",
        width: "100%",
        height: "100%",
        alignItems: "center",
        justifyContent: "center",
        background: themeColor("brand-primary", "light", palette),
      }}
    >
      <div
        style={{
          display: "flex",
          width: safeZone,
          height: safeZone,
          borderRadius: "50%",
          alignItems: "center",
          justifyContent: "center",
          background: themeColor("surface-card", "light", palette),
        }}
      >
        <img src={src} width={safeZone * 0.55} height={safeZone * 0.55} alt="" />
      </div>
    </div>
  );
};

/** One icon drawn with `src` (a data URL), as PNG bytes. */
async function draw(kind: IconKind, src: string, palette: string): Promise<ArrayBuffer> {
  const image =
    kind === "favicon"
      ? new ImageResponse(<img src={src} width={48} height={48} alt="" />, {
          width: 48,
          height: 48,
        })
      : kind === "apple"
        ? new ImageResponse(card(180, 0.8, src, palette), { width: 180, height: 180 })
        : kind === "maskable"
          ? new ImageResponse(maskable(MASKABLE_ICON.size, src, palette), {
              width: MASKABLE_ICON.size,
              height: MASKABLE_ICON.size,
            })
          : new ImageResponse(card(Number(kind), 0.6, src, palette), {
              width: Number(kind),
              height: Number(kind),
            });
  return image.arrayBuffer();
}

/**
 * The icon's PNG as base64, drawn once per (icon, mark, palette) and kept until admin settings
 * change or 10 minutes pass. The mark and the published palette (issue 1448) are part of the key
 * so a new mark or palette never shares an old drawing.
 */
export const cachedIconPng = unstable_cache(
  async (kind: IconKind, mark: LogoAsset | null, palette: string) =>
    Buffer.from(await draw(kind, await cachedMarkImageSrc(mark ?? undefined), palette)).toString(
      "base64",
    ),
  ["theme-icon-png"],
  { tags: [tags.settings], revalidate: 600 },
);

/**
 * The icon as a cacheable PNG response with an ETag; `ifNoneMatch` equal to it gives a 304. Only
 * the icon kind and the published mark and palette decide what is drawn (never the request's
 * query).
 */
export async function iconResponse(kind: IconKind, ifNoneMatch: string | null): Promise<Response> {
  const png = await cachedIconPng(kind, (await publishedMark()) ?? null, await publishedPalette());
  const etag = `"${createHash("sha256").update(png).digest("hex").slice(0, 32)}"`;
  const headers = { "Content-Type": "image/png", "Cache-Control": ICON_CACHE_CONTROL, ETag: etag };
  if (ifNoneMatch === etag) return new Response(null, { status: 304, headers });
  return new Response(Buffer.from(png, "base64"), { headers });
}
