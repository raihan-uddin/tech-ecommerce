import { isRedirectedToSuccessor, type CardProduct, type ProductRecord } from "./products.ts";

/** What a hero slide or side banner shows from its category: a product photo and a lowest price. */
export interface HeroPick {
  /** Lowest price of the category's in-stock products; null when none has a price. */
  from: number | null;
  /** Photo of the cheapest in-stock product that has one, else of any product; null if none. */
  photo: string | null;
}

const byPrice = (a: CardProduct, b: CardProduct) => (a.price ?? 0) - (b.price ?? 0);

/**
 * The "Starting ৳1,180" price and the product photo of a hero slide (Figma 198:13, 206:4355).
 * Only products a shopper can buy now count for the price: in stock (or stock unknown), with a
 * price, and not sold by the metre (a per-metre price would understate every other product).
 * `complete` = `cards` is the whole category; otherwise a lower price may be unread, so no price.
 */
export function heroPick(cards: readonly CardProduct[], complete = true): HeroPick {
  const buyable = cards
    .filter((c) => c.price !== null && c.stock !== "out_of_stock" && !c.perMetre)
    .sort(byPrice);
  const photo = buyable.find((c) => c.image)?.image ?? cards.find((c) => c.image)?.image ?? null;
  return { from: complete ? (buyable[0]?.price ?? null) : null, photo };
}

/**
 * One category's pick: the index's (`indexed`, null = no index), or a scan of its products (issue
 * 1582) where the index does not know the category or found no photo although it has `products`.
 * The index keeps the price: it covers the whole category, a scan may not.
 */
export async function pickOrScan(
  indexed: ReadonlyMap<string, HeroPick> | null,
  handle: string,
  products: number,
  scan: () => Promise<HeroPick>,
): Promise<HeroPick> {
  const pick = indexed?.get(handle);
  if (pick?.photo || (indexed && !products)) return pick ?? { from: null, photo: null };
  const scanned = await scan();
  return pick ? { from: pick.from, photo: scanned.photo } : scanned;
}

/**
 * The handles a hero slide linked to a product may show for (issue 330), from the published
 * products the Store API returned: not redirected to a successor and not out of stock. Unknown
 * stock counts as in stock, as on the cards.
 */
export function buyableHandles(
  products: readonly Pick<ProductRecord, "handle" | "metadata" | "stock_state">[],
): Set<string> {
  return new Set(
    products
      .filter((p) => !isRedirectedToSuccessor(p) && p.stock_state !== "out")
      .map((p) => p.handle),
  );
}

/**
 * Whether a slide's second button may show (review of #948): a content page (`contentPaths`,
 * slug -> path) only when the client has its text (`hasPage`); any other app route always.
 */
/** Public pages a home banner's button may point to besides categories and info pages. */
export const BANNER_LINK_ROUTES: readonly string[] = [
  "/",
  "/deals",
  "/offers",
  "/brands",
  "/stores",
];

/**
 * Whether an admin banner's own `link` (issue 1081) leads to a page this shop has: a category
 * page, the price list of a category, one of BANNER_LINK_ROUTES, a published campaign page
 * (issue 244: `campaignSlugs`) or an info page that has text.
 * Anything else (a typo, a product or page that does not exist) is not used: the banner's button
 * then goes to its category.
 */
export function bannerLinkAllowed(
  link: string,
  categoryPaths: ReadonlySet<string>,
  categoryHandles: ReadonlySet<string>,
  contentPaths: Readonly<Record<string, string>>,
  hasPage: (slug: string) => boolean,
  campaignSlugs: ReadonlySet<string> = new Set(),
): boolean {
  if (!/^\/(?:[a-z0-9-]+(?:\/[a-z0-9-]+)*)?$/.test(link)) return false;
  if (categoryPaths.has(link) || BANNER_LINK_ROUTES.includes(link)) return true;
  const list = /^\/price-list\/([a-z0-9-]+)$/.exec(link);
  if (list) return categoryHandles.has(list[1]!);
  const campaign = /^\/campaign\/([a-z0-9-]+)$/.exec(link);
  if (campaign) return campaignSlugs.has(campaign[1]!);
  const slug = Object.keys(contentPaths).find((k) => contentPaths[k] === link);
  return slug !== undefined && hasPage(slug);
}

export function slideLinkExists(
  path: string,
  contentPaths: Readonly<Record<string, string>>,
  hasPage: (slug: string) => boolean,
): boolean {
  const slug = Object.keys(contentPaths).find((k) => contentPaths[k] === path);
  return slug === undefined || hasPage(slug);
}
