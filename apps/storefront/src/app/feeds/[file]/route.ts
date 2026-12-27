import { buildFeed } from "../../../lib/feed-report.ts";
import { FEEDS, googleFeedXml, metaFeedCsv, type FeedSummary } from "../../../lib/feeds.ts";
import { site, siteUrl } from "../../../lib/site.ts";
import { isMedusaUnavailable } from "../../../lib/unavailable.ts";

// Product feeds (epic 501): /feeds/google.xml for Google Merchant Center, /feeds/meta.csv for the
// Meta catalogue. Public like the product pages they describe. Built from cached Store API data
// (tag `listing`), so a price or stock change refreshes them like the sitemaps. Shipping rows
// are the same inside and outside Dhaka fees as checkout, and only on the Google feed.

// Per request, whatever the build had: release images are built without a backend and already ran
// this way. A build with one stored the feed, and a stored route can only answer 500 while the
// backend is away, not the 503 below. The reads stay cached (data/products.ts).
export const dynamic = "force-dynamic";
// Next sends no header for such a route, and Cloudflare keeps a .csv by default when there is none:
// the feed could show old prices and stock.
const NO_STORE = { "cache-control": "no-store" };

function shippingOf(summary: FeedSummary): { inside: number; outside: number } | null {
  return summary.shipping === "shown" && summary.inside !== null && summary.outside !== null
    ? { inside: summary.inside, outside: summary.outside }
    : null;
}

export async function GET(_request: Request, { params }: RouteContext<"/feeds/[file]">) {
  const { file } = await params;
  const name = FEEDS.find((feed) => feed === file);
  if (!name) return new Response("Not found", { status: 404, headers: NO_STORE });
  try {
    const origin = siteUrl();
    const summary = await buildFeed(origin);
    return name === "google.xml"
      ? new Response(
          googleFeedXml(summary.items, { title: site.name, link: origin }, shippingOf(summary)),
          {
            headers: { "content-type": "application/xml; charset=utf-8", ...NO_STORE },
          },
        )
      : new Response(metaFeedCsv(summary.items), {
          headers: { "content-type": "text/csv; charset=utf-8", ...NO_STORE },
        });
  } catch (err) {
    if (!isMedusaUnavailable(err)) throw err;
    // Backend down: never an empty feed, which would delist every product; Merchant Center and
    // Meta retry later.
    console.error(err);
    return new Response("Feed temporarily unavailable", {
      status: 503,
      headers: { "retry-after": "600", ...NO_STORE },
    });
  }
}
