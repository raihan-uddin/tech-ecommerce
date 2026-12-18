import { logoSetFrom } from "@technova/ui";
import { ImageResponse } from "next/og";
import { brandDataUrl, themeColor } from "../../lib/brand-image.ts";
import { getStorefrontSettings } from "../../lib/data/settings.ts";
import { logoDataUrl, paletteColor } from "../../lib/og-theme.ts";
import { site } from "../../lib/site.ts";
import { siteTheme } from "../../lib/theme.ts";

// Default Open Graph image (product pages set their own photo): the dark-background logo on the
// header colour. It follows the published theme (issue 357): the palette's header colour and the
// uploaded dark logo when there is one, else the build-time logo and colour. Rebuilt when admin
// settings change (`settings` tag) and at least every 10 minutes. Never the preview draft.
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";
export const alt = site.name;
export const revalidate = 600;

const HEIGHT = 160;
/** Widest logo on the card: the image less a 50 px margin on each side. */
const MAX_WIDTH = 1100;

export default async function OpengraphImage() {
  const theme = siteTheme((await getStorefrontSettings())?.theme);
  const background =
    (theme.css && paletteColor(theme.css, "brand-primary-dark")) ||
    themeColor("brand-primary-dark");
  const set = logoSetFrom(site.logos, "", site.logo);
  const builtIn = set.dark ?? set.light;
  const uploaded = theme.logos.dark;
  const src = (uploaded && (await logoDataUrl(uploaded))) || null;
  const logo = src && uploaded ? uploaded : builtIn;
  const scale = Math.min(HEIGHT / logo.height, MAX_WIDTH / logo.width);
  return new ImageResponse(
    <div
      style={{
        display: "flex",
        width: "100%",
        height: "100%",
        alignItems: "center",
        justifyContent: "center",
        background,
      }}
    >
      <img
        src={src ?? brandDataUrl(builtIn.src)}
        width={Math.round(logo.width * scale)}
        height={Math.round(logo.height * scale)}
        alt=""
      />
    </div>,
    size,
  );
}
