import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { MedusaError } from "@medusajs/framework/utils";
import { bannerImageBytes, WARN_BYTES } from "../../../../lib/banner-image-size";

/**
 * GET /admin/home-banners/image-size?url=… (`content.view`, issue 329): the size of one banner
 * photo, read from the file with a HEAD request (lib/banner-image-size.ts), for the screen's
 * "heavy photo" warning. → {bytes (null = unknown), warn_bytes, heavy}. An address that is not a
 * banner photo of this shop is never requested: its size is unknown.
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const url = req.query.url;
  if (typeof url !== "string" || !url) {
    throw new MedusaError(MedusaError.Types.INVALID_DATA, "url: the photo's address");
  }
  const bytes = await bannerImageBytes(url, {
    mediaUrl: process.env.S3_FILE_URL,
    siteUrl: process.env.STOREFRONT_URL,
  });
  res.json({ bytes, warn_bytes: WARN_BYTES, heavy: bytes !== null && bytes > WARN_BYTES });
}
