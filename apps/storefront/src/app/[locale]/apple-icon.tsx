import { ImageResponse } from "next/og";
import { brandDataUrl, themeColor } from "../../lib/brand-image.ts";
import { site } from "../../lib/site.ts";

// Apple touch icon, generated at build from the client's favicon.svg.
export const size = { width: 180, height: 180 };
export const contentType = "image/png";

export default function AppleIcon() {
  return new ImageResponse(
    <div
      style={{
        display: "flex",
        width: "100%",
        height: "100%",
        alignItems: "center",
        justifyContent: "center",
        background: themeColor("surface-card"),
      }}
    >
      <img src={brandDataUrl(site.logos.favicon)} width={144} height={144} alt="" />
    </div>,
    size,
  );
}
