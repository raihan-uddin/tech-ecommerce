import { buildFeed } from "../../../lib/feed-report.ts";
import { siteUrl } from "../../../lib/site.ts";
import { isMedusaUnavailable } from "../../../lib/unavailable.ts";

// Counts for the SEO Center (issues 504 and 510). Same products and fees as the feed files.
// Counts only: no product ids. Not a feed file, so it is not one of FEEDS.

// Per request, like the feed files: a stored answer would be a 500 while the backend is away.
export const dynamic = "force-dynamic";
const NO_STORE = { "cache-control": "no-store" };

export async function GET() {
  try {
    const summary = await buildFeed(siteUrl());
    return Response.json(
      {
        included: summary.included,
        excluded: summary.excluded,
        shipping: summary.shipping,
        inside: summary.inside,
        outside: summary.outside,
      },
      { headers: NO_STORE },
    );
  } catch (err) {
    if (!isMedusaUnavailable(err)) throw err;
    console.error(err);
    return new Response("Feed temporarily unavailable", {
      status: 503,
      headers: { "retry-after": "600", ...NO_STORE },
    });
  }
}
