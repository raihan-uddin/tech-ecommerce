/**
 * Server-side checks on the banner photos of the `home_banners` setting (issue 1081), run when
 * staff save it. The schema (@technova/clients/home-banners) already allows only the client's
 * own `/brand/banners/…` files or https URLs; here an https URL must be on the public media host
 * (S3_FILE_URL: where `POST /admin/uploads` puts images, and `media.<domain>/banners/`), and the
 * file must answer as an image the shop serves (webp, avif, jpeg, png) of at most MAX_BYTES.
 */

import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";

export const MAX_BYTES = 2 * 1024 * 1024;
/** HEAD requests sent at once when a setting is saved. */
export const CHECKS_AT_ONCE = 6;
const TYPES = new Set(["image/webp", "image/avif", "image/jpeg", "image/png"]);

type Photos = {
  image?: string;
  imageMobile?: string;
  imageBn?: string;
  imageMobileBn?: string;
};
type Banner = Photos & {
  /** The first hero slide's B version (issue 139): its photos are checked like the slide's. */
  alternative?: Photos;
  enabled?: boolean;
  startsAt?: string;
  endsAt?: string;
};
type Value = { heroSlides?: Banner[]; heroBanners?: Banner[]; promoBanners?: Banner[] };

/** Every https image URL in the value, with where it is (for the error message). */
export function bannerImageUrls(value: Value): { where: string; url: string }[] {
  const out: { where: string; url: string }[] = [];
  for (const list of ["heroSlides", "heroBanners", "promoBanners"] as const) {
    (value[list] ?? []).forEach((b, i) => {
      for (const [photos, at] of [
        [b, `${list}.${i}`],
        [b.alternative ?? {}, `${list}.${i}.alternative`],
      ] as const) {
        for (const field of ["image", "imageMobile", "imageBn", "imageMobileBn"] as const) {
          const url = photos[field];
          if (url?.startsWith("https://")) out.push({ where: `${at}.${field}`, url });
        }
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
  return imageUrlsProblem(bannerImageUrls(value), mediaUrl, fetchFn);
}

/**
 * A hero slide's linked product (issue 330) must be a product the shop sells: published and in
 * the shop's sales channel, so a typo (or a product of another channel, which the storefront
 * never sees) is refused with the field it is in instead of hiding the slide. `sold` = those
 * among the linked handles. An out-of-stock product is accepted: its slide returns with the stock.
 */
export function slideProductProblem(
  value: { heroSlides?: { product?: string }[] },
  sold: ReadonlySet<string>,
): string | null {
  const i = (value.heroSlides ?? []).findIndex((s) => s.product && !sold.has(s.product));
  return i < 0
    ? null
    : `heroSlides.${i}.product: no published product in the shop's sales channel has the handle "${value.heroSlides![i]!.product}"`;
}

/** The linked products of the hero slides, looked up and checked (`slideProductProblem`). */
export async function bannerProductProblem(
  container: MedusaContainer,
  value: { heroSlides?: { product?: string }[] },
): Promise<string | null> {
  const handles = [...new Set((value.heroSlides ?? []).flatMap((s) => s.product ?? []))];
  if (!handles.length) return null;
  const [shop] = await container
    .resolve(Modules.STORE)
    .listStores({}, { select: ["id", "default_sales_channel_id"], take: 1 });
  const channel = shop?.default_sales_channel_id;
  const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "product",
    fields: ["handle", "sales_channels.id"],
    filters: { handle: handles, status: "published" },
  });
  const sold = (data as { handle: string; sales_channels?: ({ id: string } | null)[] | null }[])
    .filter((p) => !!channel && (p.sales_channels ?? []).some((c) => c?.id === channel))
    .map((p) => p.handle);
  return slideProductProblem(value, new Set(sold));
}

/**
 * The same checks for any list of photos (`where` names the field in the message); the campaign
 * pages' hero photos use them too (issue 244).
 */
export async function imageUrlsProblem(
  urls: readonly { where: string; url: string }[],
  mediaUrl: string | undefined,
  fetchFn: typeof fetch = fetch,
): Promise<string | null> {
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
  // Each address once, CHECKS_AT_ONCE at a time; the first problem in the value's order wins.
  const unique = [...new Map(urls.map((u) => [u.url, u])).values()];
  for (let i = 0; i < unique.length; i += CHECKS_AT_ONCE) {
    const problems = await Promise.all(
      unique.slice(i, i + CHECKS_AT_ONCE).map((u) => photoProblem(u, fetchFn)),
    );
    const first = problems.find((p) => p !== null);
    if (first) return first;
  }
  return null;
}

async function photoProblem(
  { where, url }: { where: string; url: string },
  fetchFn: typeof fetch,
): Promise<string | null> {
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
  return null;
}

/** Switched on and inside its dates at `now` (as @technova/clients/home-banners `isActive`). */
export function isActiveBanner(b: Banner, now: number): boolean {
  if (b.enabled === false) return false;
  if (b.startsAt && Date.parse(b.startsAt) > now) return false;
  if (b.endsAt && Date.parse(b.endsAt) <= now) return false;
  return true;
}

/**
 * The setting as the Store API publishes it: only the entries shown at `now`, so banners that
 * are switched off or scheduled for later (an unannounced campaign) are not public. A list the
 * setting holds stays a list (possibly empty), so the storefront still prefers it to client.json.
 */
export function publicHomeBanners(value: unknown, now: number): unknown {
  if (!value || typeof value !== "object") return value ?? null;
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>).map(([k, list]) => [
      k,
      Array.isArray(list) ? list.filter((b) => isActiveBanner(b as Banner, now)) : list,
    ]),
  );
}
