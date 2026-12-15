// Brand pages with a query string (sort, page): rendered per request, never cached. Reached only
// through the proxy's rewrite (lib/query-route.ts, issue 1274); the clean URL is the cached route.
export const dynamic = "force-dynamic";

export { default, generateMetadata } from "../../../brand/[handle]/brand-page.tsx";
