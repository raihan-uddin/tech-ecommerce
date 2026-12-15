import { withoutQuery } from "../../../../lib/query-route.ts";
import CategoryPage, { generateMetadata as metadata } from "../../[...rest]/page.tsx";

// A product page's clean URL: cached (ISR), revalidated by its `product:<handle>` tag and the
// 10-minute safety net. Reached only through the proxy's rewrite (lib/query-route.ts, issue 1274);
// a listing or a URL with a query string stays on ../../[...rest].

/** Nothing at build (release images have no backend): every page is cached on its first visit. */
export function generateStaticParams() {
  return [];
}

export const generateMetadata = withoutQuery(metadata);
export default withoutQuery(CategoryPage);
