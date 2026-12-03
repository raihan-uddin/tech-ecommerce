import { logoSetFrom } from "@technova/ui";
import { ImageResponse } from "next/og";
import { brandDataUrl, themeColor } from "../../lib/brand-image.ts";
import { site } from "../../lib/site.ts";

// Default Open Graph image (product pages set their own photo), generated at build: the client's
// dark logo on the header colour.
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";
export const alt = site.name;

export default function OpengraphImage() {
  const set = logoSetFrom(site.logos, "", site.logo);
  const logo = set.dark ?? set.light;
  const height = 160;
  const width = Math.round((logo.width / logo.height) * height);
  return new ImageResponse(
    <div
      style={{
        display: "flex",
        width: "100%",
        height: "100%",
        alignItems: "center",
        justifyContent: "center",
        background: themeColor("brand-primary-dark"),
      }}
    >
      <img src={brandDataUrl(logo.src)} width={width} height={height} alt="" />
    </div>,
    size,
  );
}
