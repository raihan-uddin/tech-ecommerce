import { withoutQuery } from "../../../../lib/query-route.ts";
import BrandPage, { generateMetadata as metadata } from "./brand-page.tsx";

// The clean URL of a brand page: cached (ISR). A URL with a query string (sort, page) is served by
// ../../_q/brand (lib/query-route.ts, issue 1274).

/** Nothing at build (release images have no backend): every page is cached on its first visit. */
export function generateStaticParams() {
  return [];
}

export const generateMetadata = withoutQuery(metadata);
export default withoutQuery(BrandPage);
