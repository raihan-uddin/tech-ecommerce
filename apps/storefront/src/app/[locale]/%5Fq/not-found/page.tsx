import type { Locale } from "next-intl";
import { setRequestLocale } from "next-intl/server";
import NotFound from "../../not-found.tsx";

// The shop's 404 as a page of its own (issue 1482), reached only through the proxy's rewrite with
// status 404, for a path it can tell is nothing (lib/query-route.ts `missingRoute`). Rendered as
// any page, so the document is complete HTML with the header and footer: a page that calls
// notFound() gets Next's error shell instead, which only a browser with scripts fills in. Per
// request, so no unknown URL becomes an ISR entry; Next adds `noindex` for the 404 status.
export const dynamic = "force-dynamic";

export default async function NotFoundPage({ params }: { params: Promise<{ locale: string }> }) {
  setRequestLocale((await params).locale as Locale);
  return <NotFound />;
}
