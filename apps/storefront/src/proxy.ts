import createMiddleware from "next-intl/middleware";
import { routing } from "./i18n/routing.ts";

// Path-based locale only: "/bn/…" is Bangla, everything else is English (rewritten internally to
// the [locale] segment). No Accept-Language redirect.
export default createMiddleware(routing);

export const config = {
  // Skip API routes, Next internals and files with an extension (robots.txt, sitemap.xml, images).
  matcher: ["/((?!api|_next|_vercel|.*\\..*).*)"],
};
