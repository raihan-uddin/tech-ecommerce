import { withoutQuery } from "../../../../lib/query-route.ts";
import PriceListPage, { generateMetadata as metadata } from "./price-list-page.tsx";

// The clean URL of a price list: cached (ISR). A URL with a query string (brand, page) is served
// by ../../_q/price-list (lib/query-route.ts, issue 1274).

/** Nothing at build (release images have no backend): every page is cached on its first visit. */
export function generateStaticParams() {
  return [];
}

export const generateMetadata = withoutQuery(metadata);
export default withoutQuery(PriceListPage);
