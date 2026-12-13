/**
 * Server-side checks on the banner photos of the `home_banners` setting (issue 1081), run when
 * staff save it. The schema (@technova/clients/home-banners) already allows only the client's
 * own `/brand/banners/…` files or https URLs; here an https URL must be on the public media host
 * (S3_FILE_URL: where `POST /admin/uploads` puts images, and `media.<domain>/banners/`), and the
 * file must answer as an image the shop serves (webp, avif, jpeg, png) of at most MAX_BYTES.
 */

export const MAX_BYTES = 2 * 1024 * 1024;
const TYPES = new Set(["image/webp", "image/avif", "image/jpeg", "image/png"]);

type Banner = { image?: string; imageMobile?: string };
type Value = { heroSlides?: Banner[]; heroBanners?: Banner[]; promoBanners?: Banner[] };

/** Every https image URL in the value, with where it is (for the error message). */
export function bannerImageUrls(value: Value): { where: string; url: string }[] {
  const out: { where: string; url: string }[] = [];
  for (const list of ["heroSlides", "heroBanners", "promoBanners"] as const) {
    (value[list] ?? []).forEach((b, i) => {
      for (const field of ["image", "imageMobile"] as const) {
        const url = b[field];
        if (url?.startsWith("https://")) out.push({ where: `${list}.${i}.${field}`, url });
      }
    });
  }
  return out;
}

/**
 * Why the value's photos cannot be saved, or null. `mediaUrl` = S3_FILE_URL; without it no
 * uploaded photo is accepted (only the client's own `/brand/banners/` files).
 */
export async function bannerImageProblem(
  value: Value,
  mediaUrl: string | undefined,
  fetchFn: typeof fetch = fetch,
): Promise<string | null> {
  const urls = bannerImageUrls(value);
  if (!urls.length) return null;
  let host: string;
  try {
    host = new URL(mediaUrl ?? "").host;
  } catch {
    return `${urls[0]!.where}: uploaded photos are not set up on this installation (S3_FILE_URL)`;
  }
  for (const { where, url } of urls) {
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      return `${where}: not a valid address`;
    }
    if (parsed.protocol !== "https:" || parsed.host !== host) {
      return `${where}: only photos uploaded to this shop's media storage (${host})`;
    }
  }
  for (const { where, url } of [...new Map(urls.map((u) => [u.url, u])).values()]) {
    let res: Response;
    try {
      res = await fetchFn(url, {
        method: "HEAD",
        redirect: "error",
        signal: AbortSignal.timeout(5000),
      });
    } catch {
      return `${where}: the photo could not be reached`;
    }
    if (!res.ok) return `${where}: the photo answered ${res.status}`;
    const type = (res.headers.get("content-type") ?? "").split(";")[0]!.trim().toLowerCase();
    if (!TYPES.has(type)) return `${where}: not a WebP, AVIF, JPEG or PNG image`;
    const size = Number(res.headers.get("content-length"));
    if (!Number.isFinite(size) || size <= 0) return `${where}: the photo's size is unknown`;
    if (size > MAX_BYTES) return `${where}: larger than 2 MB`;
  }
  return null;
}
