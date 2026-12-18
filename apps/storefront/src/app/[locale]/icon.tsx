import { ImageResponse } from "next/og";
import { cachedMarkImageSrc, publishedMark } from "../../lib/theme-icons.ts";

// 48×48 PNG favicon (also /favicon.ico): the published theme's square mark (issue 1423), else the
// client's favicon.svg. Rebuilt when admin settings change (`settings` tag) and at least every
// 10 minutes; the links carry the mark's version so browsers fetch it again.
export const size = { width: 48, height: 48 };
export const contentType = "image/png";
export const dynamic = "force-dynamic";

export default async function Icon() {
  const src = await cachedMarkImageSrc(await publishedMark());
  return new ImageResponse(<img src={src} width={48} height={48} alt="" />, size);
}
