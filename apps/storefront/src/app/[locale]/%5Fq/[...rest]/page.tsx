// Category, landing and product pages with a query string the page reads (sort, filters, page):
// rendered per request, never cached. Reached only through the proxy's rewrite
// (lib/query-route.ts, issue 1274); the clean URL is the cached route ../../[...rest].
export const dynamic = "force-dynamic";

export { default, generateMetadata } from "../../[...rest]/category-page.tsx";
