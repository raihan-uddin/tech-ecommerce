import { connection } from "next/server";
import { buildFeed } from "../../../lib/feed-report.ts";
import {
  FEEDS,
  googleFeedXml,
  metaFeedCsv,
  type FeedName,
  type FeedSummary,
} from "../../../lib/feeds.ts";
import { MedusaUnavailableError } from "../../../lib/data/store.ts";
import { site, siteUrl } from "../../../lib/site.ts";

// Product feeds (epic 501): /feeds/google.xml for Google Merchant Center, /feeds/meta.csv for the
// Meta catalogue. Public like the product pages they describe. Built from cached Store API data
// (tag `listing`), so a price or stock change refreshes them like the sitemaps. Shipping rows
// are the same inside and outside Dhaka fees as checkout, and only on the Google feed.

export const dynamicParams = false;
// Static, refreshed by the `listing` tag; this is the safety net (store.ts SAFETY_REVALIDATE_SECONDS).
export const revalidate = 600;

export function generateStaticParams() {
  return FEEDS.map((file) => ({ file }));
}

function shippingOf(summary: FeedSummary): { inside: number; outside: number } | null {
  return summary.shipping === "shown" && summary.inside !== null && summary.outside !== null
    ? { inside: summary.inside, outside: summary.outside }
    : null;
}

export async function GET(_request: Request, { params }: RouteContext<"/feeds/[file]">) {
  const name = (await params).file as FeedName;
  try {
    const origin = siteUrl();
    const summary = await buildFeed(origin);
    return name === "google.xml"
      ? new Response(
          googleFeedXml(summary.items, { title: site.name, link: origin }, shippingOf(summary)),
          {
            headers: { "content-type": "application/xml; charset=utf-8" },
          },
        )
      : new Response(metaFeedCsv(summary.items), {
          headers: { "content-type": "text/csv; charset=utf-8" },
        });
  } catch (err) {
    if (!(err instanceof MedusaUnavailableError)) throw err;
    // Backend down: answer per request (never cache an empty feed, which would delist every
    // product); Merchant Center and Meta retry later.
    await connection();
    console.error(err);
    return new Response("Feed temporarily unavailable", {
      status: 503,
      headers: { "retry-after": "600" },
    });
  }
}
