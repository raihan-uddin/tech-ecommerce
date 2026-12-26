import { shopWorks } from "../../../lib/shop-status.ts";

// GET /api/status (issue 1872): the public address for uptime checks. 200 `ok` when the shop, its
// backend, the database and Redis work together, else 503 `unavailable`. Anyone may call it, so it
// never says which part is down. Not the container healthcheck: that is /api/health.
export const dynamic = "force-dynamic";

export async function GET() {
  const ok = await shopWorks();
  return new Response(ok ? "ok" : "unavailable", {
    status: ok ? 200 : 503,
    headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "private, no-store" },
  });
}
