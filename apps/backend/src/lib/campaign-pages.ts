import type { MedusaContainer } from "@medusajs/framework/types";
import { Modules } from "@medusajs/framework/utils";
import { imageUrlsProblem } from "./home-banners";

/**
 * Server-side checks on the `campaign_pages` setting beyond its shape (issue 244), run when staff
 * save it: the hero photos as for home banners (media host, image, ≤ 2 MB), every category
 * handle exists and every hand-picked product is a published product, so a typo is refused with
 * the field it is in instead of giving an empty page.
 */

type Campaign = {
  slug: string;
  enabled?: boolean;
  image?: string;
  imageMobile?: string;
  category?: string;
  products?: string[];
};
type Value = { campaigns?: Campaign[] };

/** Every https photo of the value, with where it is. */
export function campaignImageUrls(value: Value): { where: string; url: string }[] {
  return (value.campaigns ?? []).flatMap((c, i) =>
    (["image", "imageMobile"] as const)
      .filter((f) => c[f]?.startsWith("https://"))
      .map((f) => ({ where: `campaigns.${i}.${f}`, url: c[f]! })),
  );
}

/** The first handle not in `known`, as a message naming its field, or null. */
export function unknownHandle(
  value: Value,
  categories: ReadonlySet<string>,
  products: ReadonlySet<string>,
): string | null {
  for (const [i, c] of (value.campaigns ?? []).entries()) {
    if (c.category && !categories.has(c.category)) {
      return `campaigns.${i}.category: no category has the handle "${c.category}"`;
    }
    const j = (c.products ?? []).findIndex((h) => !products.has(h));
    if (j >= 0) {
      return `campaigns.${i}.products.${j}: no published product has the handle "${c.products![j]}"`;
    }
  }
  return null;
}

/** Why the value cannot be saved, or null. `mediaUrl` = S3_FILE_URL. */
export async function campaignPagesProblem(
  container: MedusaContainer,
  value: Value,
  mediaUrl: string | undefined,
  fetchFn: typeof fetch = fetch,
): Promise<string | null> {
  const campaigns = value.campaigns ?? [];
  const categoryHandles = [...new Set(campaigns.flatMap((c) => (c.category ? [c.category] : [])))];
  const productHandles = [...new Set(campaigns.flatMap((c) => c.products ?? []))];
  const product = container.resolve(Modules.PRODUCT);
  const [categories, products] = await Promise.all([
    categoryHandles.length
      ? product.listProductCategories(
          { handle: categoryHandles },
          { select: ["handle"], take: categoryHandles.length },
        )
      : [],
    productHandles.length
      ? product.listProducts(
          { handle: productHandles, status: "published" },
          { select: ["handle"], take: productHandles.length },
        )
      : [],
  ]);
  return (
    unknownHandle(
      value,
      new Set(categories.map((c) => c.handle)),
      new Set(products.map((p) => p.handle)),
    ) ?? (await imageUrlsProblem(campaignImageUrls(value), mediaUrl, fetchFn))
  );
}

/**
 * The setting as the Store API publishes it: switched-off campaigns (drafts) stay in the admin.
 * Upcoming and ended ones are public: an upcoming page is noindex until its start, an ended one
 * keeps its URL with an "ended" banner.
 */
export function publicCampaignPages(value: unknown): { campaigns: unknown[] } {
  const list = (value as Value | null)?.campaigns;
  return { campaigns: Array.isArray(list) ? list.filter((c) => c.enabled !== false) : [] };
}
