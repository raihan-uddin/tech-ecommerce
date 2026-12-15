import { withoutQuery } from "../../../lib/query-route.ts";
import CategoryPage, { generateMetadata as metadata } from "./category-page.tsx";

// The clean URL of a category, landing or product page: cached (ISR), revalidated by tag and the
// 10-minute safety net. A URL with a query string is served by ../_q (lib/query-route.ts, issue 1274).

/** Nothing at build (release images have no backend): every page is cached on its first visit. */
export function generateStaticParams() {
  return [];
}

export const generateMetadata = withoutQuery(metadata);
export default withoutQuery(CategoryPage);
