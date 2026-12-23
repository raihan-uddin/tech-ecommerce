/**
 * How heavy a banner photo is (issue 329): the home banners screen warns, and does not block,
 * when a photo is over WARN_BYTES, because the hero is the first thing a phone downloads. The
 * setting stores only the photo's address, so the size is asked from the file itself with a HEAD
 * request made here, on the server: an uploaded photo on the public media host (S3_FILE_URL), or
 * one of the client's own `/brand/banners/…` files on the shop (STOREFRONT_URL). Any other
 * address, or a file that does not answer with its size, is "unknown" (null): no warning.
 */

export const WARN_BYTES = 200 * 1024;
/** One of the client's own banner files, as @technova/clients/home-banners `bannerImage`. */
const OWN_FILE = /^\/brand\/banners\/[a-z0-9-]+\.(?:webp|avif|jpg|png)$/;

export async function bannerImageBytes(
  image: string,
  hosts: { mediaUrl: string | undefined; siteUrl: string | undefined },
  fetchFn: typeof fetch = fetch,
): Promise<number | null> {
  let url: URL;
  try {
    if (OWN_FILE.test(image)) {
      url = new URL(image, hosts.siteUrl);
    } else {
      url = new URL(image);
      if (url.protocol !== "https:" || url.host !== new URL(hosts.mediaUrl ?? "").host) return null;
    }
  } catch {
    return null;
  }
  try {
    const res = await fetchFn(url, {
      method: "HEAD",
      redirect: "error",
      signal: AbortSignal.timeout(5000),
    });
    const size = Number(res.headers.get("content-length"));
    return res.ok && Number.isFinite(size) && size > 0 ? size : null;
  } catch {
    return null;
  }
}
