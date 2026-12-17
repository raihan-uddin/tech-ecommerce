import { listCategories } from "./data/categories.ts";
import { listProductsForFeed } from "./data/products.ts";
import { getStorefrontSettings } from "./data/settings.ts";
import { deliveryFees } from "./delivery-zone.ts";
import { feedShipping, summarizeFeed, type FeedSummary } from "./feeds.ts";

// One reading for /feeds/google.xml, /feeds/meta.csv and /feeds/status, so the files and the
// counts cannot disagree. Shipping is the checkout zone fees. A missing fee, or a settings
// read that fails, omits shipping. The free-delivery cart total is not turned into 0: the
// product page still shows the zone fee until the cart reaches it. Only a failed product or
// category read fails the feed.

async function readShipping(): Promise<{ inside: number; outside: number } | null> {
  try {
    const settings = await getStorefrontSettings();
    return feedShipping(deliveryFees(settings?.delivery));
  } catch {
    return null;
  }
}

/** The items both feeds list, the reasons products were left out, and the zone fees. */
export async function buildFeed(origin: string): Promise<FeedSummary> {
  const [products, categories, shipping] = await Promise.all([
    listProductsForFeed(),
    listCategories(),
    readShipping(),
  ]);
  return summarizeFeed(
    products,
    {
      origin,
      categories: new Map(categories.map((c) => [c.id, c])),
      categoryHandles: new Set(categories.map((c) => c.handle)),
    },
    shipping,
  );
}
