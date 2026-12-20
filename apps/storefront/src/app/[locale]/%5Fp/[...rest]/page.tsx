import { withoutQuery } from "../../../../lib/query-route.ts";
import CategoryPage, { generateMetadata as metadata } from "../../[...rest]/page.tsx";

// A product page's clean URL: cached (ISR), revalidated by its `product:<handle>` tag and the
// 10-minute safety net. Reached only through the proxy's rewrite (lib/query-route.ts, issue 1274),
// for a known product (issue 1482); a listing, a URL with a query string or any other path stays
// on ../../[...rest].

/** Nothing at build (release images have no backend): every page is cached on its first visit. */
export function generateStaticParams() {
  return [];
}

type Props = Parameters<typeof CategoryPage>[0];

export const generateMetadata = withoutQuery((props: Props) => metadata({ ...props, twin: true }));
export default withoutQuery((props: Props) => CategoryPage({ ...props, twin: true }));
