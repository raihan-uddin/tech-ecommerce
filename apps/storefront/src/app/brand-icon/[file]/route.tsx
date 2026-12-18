import { ImageResponse } from "next/og";
import { themeColor } from "../../../lib/brand-image.ts";
import { cachedMarkImageSrc, publishedMark } from "../../../lib/theme-icons.ts";
import { MANIFEST_ICON_SIZES, MASKABLE_ICON } from "../../../lib/web-manifest.ts";

// 192 and 512 px PNG icons for the web app manifest (installable-app check), generated from the
// published theme's square mark (issue 1423), else the client's favicon.svg, like the
// apple-touch icon; rebuilt when admin settings change and at least every 10 minutes. The mark sits in the centre 60% so it survives a
// maskable crop. The .png in the path keeps the locale proxy off it (its matcher skips file extensions); /api is blocked by Caddy.
// maskable-512.png (issue 1263): brand colour full bleed so Android can crop it to any shape, and a
// card-coloured disc filling the 80% safe zone so the mark keeps its contrast on any brand colour.
export const dynamic = "force-static";
export const revalidate = 600;

export function generateStaticParams() {
  return [
    ...MANIFEST_ICON_SIZES.map((size) => ({ file: `${size}.png` })),
    { file: MASKABLE_ICON.file },
  ];
}

export async function GET(_request: Request, { params }: { params: Promise<{ file: string }> }) {
  const file = (await params).file;
  const size = Number(/^(\d+)\.png$/.exec(file)?.[1]);
  if (file !== MASKABLE_ICON.file && !MANIFEST_ICON_SIZES.includes(size)) {
    return new Response("Not found", { status: 404 });
  }
  const src = await cachedMarkImageSrc(await publishedMark());
  if (file === MASKABLE_ICON.file) return maskableIcon(MASKABLE_ICON.size, src);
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
      <img src={src} width={size * 0.6} height={size * 0.6} alt="" />
    </div>,
    { width: size, height: size },
  );
}

function maskableIcon(size: number, src: string) {
  const safeZone = size * 0.8;
  return new ImageResponse(
    <div
      style={{
        display: "flex",
        width: "100%",
        height: "100%",
        alignItems: "center",
        justifyContent: "center",
        background: themeColor("brand-primary"),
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
          background: themeColor("surface-card"),
        }}
      >
        <img src={src} width={safeZone * 0.55} height={safeZone * 0.55} alt="" />
      </div>
    </div>,
    { width: size, height: size },
  );
}
