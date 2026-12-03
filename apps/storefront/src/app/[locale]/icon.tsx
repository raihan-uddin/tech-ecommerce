import { ImageResponse } from "next/og";
import { brandDataUrl } from "../../lib/brand-image.ts";
import { site } from "../../lib/site.ts";

// 48×48 PNG favicon generated at build from the client's favicon.svg (PNG fallback next to the
// SVG icon; nothing committed).
export const size = { width: 48, height: 48 };
export const contentType = "image/png";

export default function Icon() {
  return new ImageResponse(
    <img src={brandDataUrl(site.logos.favicon)} width={48} height={48} alt="" />,
    size,
  );
}
