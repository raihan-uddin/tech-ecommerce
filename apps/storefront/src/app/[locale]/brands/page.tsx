import { withoutQuery } from "../../../lib/query-route.ts";
import BrandsPage, { generateMetadata as metadata } from "./brands-page.tsx";

// All Brands without `?q=`: cached (ISR). With a query it is served by ../_q/brands
// (lib/query-route.ts, issue 1274).

export const generateMetadata = withoutQuery(metadata);
export default withoutQuery(BrandsPage);
