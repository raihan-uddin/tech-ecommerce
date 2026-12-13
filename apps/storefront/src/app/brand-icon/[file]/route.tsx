import { ImageResponse } from "next/og";
import { brandDataUrl, themeColor } from "../../../lib/brand-image.ts";
import { site } from "../../../lib/site.ts";
import { MANIFEST_ICON_SIZES } from "../../../lib/web-manifest.ts";

// 192 and 512 px PNG icons for the web app manifest (installable-app check), generated from the
// client's favicon.svg like the apple-touch icon. The mark sits in the centre 60% so it survives a
// maskable crop. The .png in the path keeps the locale proxy off it (its matcher skips file extensions); /api is blocked by Caddy.
export const dynamic = "force-static";

export function generateStaticParams() {
  return MANIFEST_ICON_SIZES.map((size) => ({ file: `${size}.png` }));
}

export async function GET(_request: Request, { params }: { params: Promise<{ file: string }> }) {
  const size = Number(/^(\d+)\.png$/.exec((await params).file)?.[1]);
  if (!MANIFEST_ICON_SIZES.includes(size)) return new Response("Not found", { status: 404 });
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
      <img src={brandDataUrl(site.logos.favicon)} width={size * 0.6} height={size * 0.6} alt="" />
    </div>,
    { width: size, height: size },
  );
}
