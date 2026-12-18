import { ImageResponse } from "next/og";
import { themeColor } from "../../lib/brand-image.ts";
import { cachedMarkImageSrc, publishedMark } from "../../lib/theme-icons.ts";

// Apple touch icon: the published theme's square mark (issue 1423), else the client's
// favicon.svg. Rebuilt when admin settings change and at least every 10 minutes.
export const size = { width: 180, height: 180 };
export const contentType = "image/png";
export const dynamic = "force-dynamic";

export default async function AppleIcon() {
  const src = await cachedMarkImageSrc(await publishedMark());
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
      <img src={src} width={144} height={144} alt="" />
    </div>,
    size,
  );
}
