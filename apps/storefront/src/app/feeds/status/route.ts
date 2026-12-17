import { connection } from "next/server";
import { buildFeed } from "../../../lib/feed-report.ts";
import { MedusaUnavailableError } from "../../../lib/data/store.ts";
import { siteUrl } from "../../../lib/site.ts";

// Counts for the SEO Center (issues 504 and 510). Same products and fees as the feed files.
// Counts only: no product ids. Not a feed file, so it is not one of FEEDS.

export const revalidate = 600;

export async function GET() {
  try {
    const summary = await buildFeed(siteUrl());
    return Response.json({
      included: summary.included,
      excluded: summary.excluded,
      shipping: summary.shipping,
      inside: summary.inside,
      outside: summary.outside,
    });
  } catch (err) {
    if (!(err instanceof MedusaUnavailableError)) throw err;
    await connection();
    console.error(err);
    return new Response("Feed temporarily unavailable", {
      status: 503,
      headers: { "retry-after": "600" },
    });
  }
}
