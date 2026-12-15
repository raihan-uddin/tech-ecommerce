// Price lists with a query string (brand, spec filters, page): rendered per request, never cached.
// Reached only through the proxy's rewrite (lib/query-route.ts, issue 1274); the clean URL is the
// cached route.
export const dynamic = "force-dynamic";

export { default, generateMetadata } from "../../../price-list/[category]/price-list-page.tsx";
