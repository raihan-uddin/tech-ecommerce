import createMiddleware from "next-intl/middleware";
import { NextResponse, type NextRequest } from "next/server";
import { routing } from "./i18n/routing.ts";
import {
  banglaSiteLive,
  englishPath,
  isBanglaPath,
  mayBeBanglaOnly,
  metaPixelSaved,
} from "./lib/bangla-site-proxy.ts";
import { isProductionHost } from "./lib/hosts.ts";
import { indexNowKeyFile } from "./lib/indexnow.ts";
import { gonePageHtml } from "./lib/gone-page.ts";
import {
  catalogueRoutePath,
  contentRoutePath,
  EDGE_AWAY,
  EDGE_STALE,
  EDGE_STALE_HEADER,
  edgePage,
  edgeStalePages,
  hasPageQuery,
  isInternalPath,
  missingRoute,
  NOT_FOUND_SEGMENT,
  QUERY_SEGMENT,
} from "./lib/query-route.ts";
import { getGonePaths, getRedirectRules, isGone, redirectLocation } from "./lib/redirects.ts";
import { contentSecurityPolicy } from "./lib/security-headers.ts";
import { site } from "./lib/site.ts";
import { cmsActionIds } from "./payload/action-ids.ts";
import { cmsContainerPath } from "./payload/enabled.ts";
import { fileTooLarge, uploadTooLarge } from "./payload/upload-limit.ts";
import {
  categoryHandles,
  getTopCategoryHandles,
  knownTopCategories,
} from "./lib/top-categories.ts";
import { productExists } from "./lib/product-exists.ts";
import { productHandles } from "./lib/product-handles.ts";
import { CMS_PREVIEW_COOKIE, isCmsPreviewPath } from "./lib/cms/preview-core.ts";
import { madeFromOldAnswers } from "./lib/unavailable.ts";
import { knownGuides, knownStores } from "./lib/known-slugs.ts";
import {
  BYPASS_COOKIE,
  hasPreviewCookie,
  PREVIEW_COOKIE,
  PREVIEW_HEADERS,
} from "./lib/theme-preview-core.ts";

// Path-based locale only: "/bn/…" is Bangla, everything else is English (rewritten internally to
// the [locale] segment). No Accept-Language redirect.
const intl = createMiddleware(routing);

/** Paths served as-is, without the locale rewrite (a `.txt` that is not the IndexNow key too).
 * /cms is Payload's admin and API (app/(payload), issue 1303; Caddy serves it on admin.<domain>). */
const NO_LOCALE =
  /^\/(?:api\/|cms(?:\/|$)|robots\.txt$|sitemap\.xml$|sitemaps\/|feeds\/|[^/]+\.txt$)/;

/** The admin's 301 for this page request, if its path is on the Redirects list (issue 261). */
async function redirectFromList(request: NextRequest): Promise<NextResponse | null> {
  if (request.method !== "GET" && request.method !== "HEAD") return null;
  const to = redirectLocation(
    await getRedirectRules(),
    request.nextUrl.pathname,
    routing.locales,
    routing.defaultLocale,
  );
  if (!to) return null;
  // Same host, new path, query string kept (Next sends a same-origin Location as a path).
  const url = request.nextUrl.clone();
  url.pathname = to;
  return NextResponse.redirect(url, 301);
}

/** A real 410 for a path the admin marked gone (issue 517): checked before the 301 rules. */
async function goneFromList(request: NextRequest): Promise<NextResponse | null> {
  if (request.method !== "GET" && request.method !== "HEAD") return null;
  const { pathname } = request.nextUrl;
  if (!isGone(await getGonePaths(), pathname, routing.locales, routing.defaultLocale)) return null;
  return new NextResponse(request.method === "HEAD" ? null : gonePageHtml(pathname, site.name), {
    status: 410,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "x-robots-tag": "noindex, nofollow",
      // Short, so removing the rule in admin takes effect soon (the rules list lives a minute).
      "cache-control": "public, max-age=60",
    },
  });
}

/**
 * While the Bangla site is off (issue 1435): /bn/… answers 302 to the same page in English, query
 * kept (a guide article passes: it may be Bangla-only, the page decides). Temporary, not 301 (lead, 19 Dec): switching it back on must not leave search engines
 * with "moved permanently". Not in an admin's theme preview, so a draft that switches it back on
 * can be previewed. A short lifetime at the edge (a publish also purges it).
 */
async function banglaOff(request: NextRequest): Promise<NextResponse | null> {
  if (request.method !== "GET" && request.method !== "HEAD") return null;
  const { pathname } = request.nextUrl;
  if (
    !(routing.locales as readonly string[]).includes("bn") ||
    !isBanglaPath(pathname) ||
    mayBeBanglaOnly(pathname)
  ) {
    return null;
  }
  if (hasPreviewCookie(request.cookies) || (await banglaSiteLive())) return null;
  const url = request.nextUrl.clone();
  url.pathname = englishPath(pathname);
  const response = NextResponse.redirect(url, 302);
  response.headers.set("cache-control", "public, max-age=300");
  return response;
}

/**
 * The shop's 404 page with status 404, for a page path the catch-all route has nothing at (issue
 * 1482, lib/query-route.ts `missingRoute`): complete server-rendered HTML in the path's locale.
 * Any other 404 is decided by its page (notFound()), which Next answers with its error shell.
 * After `getTopCategoryHandles()`, which loads the category list this reads.
 */
async function notFoundRoute(request: NextRequest): Promise<NextResponse | null> {
  if (request.method !== "GET" && request.method !== "HEAD") return null;
  // Documents only. The App Router's own requests (a navigation, or the prefetch of the language
  // link on a 404) go to the page as before: the router drops an answer that is not 200 without
  // reading it, which leaves the connection open. Next hides its router headers and `_rsc` from
  // the proxy, so the browser's own Sec-Fetch-Dest tells them apart ("empty" for a fetch); a
  // client that sends none (a crawler, curl) asks for a document.
  const dest = request.headers.get("sec-fetch-dest");
  if (dest && dest !== "document") return null;
  const missing = missingRoute(
    request.nextUrl.pathname,
    routing.locales,
    routing.defaultLocale,
    categoryHandles(),
    productHandles(),
  );
  if (!missing) return null;
  if (missing.lookup !== null && (await productExists(missing.lookup)) !== false) return null;
  const url = request.nextUrl.clone();
  url.pathname = `/${missing.locale}/${QUERY_SEGMENT}/${NOT_FOUND_SEGMENT}`;
  const headers = new Headers(request.headers);
  headers.set("X-NEXT-INTL-LOCALE", missing.locale);
  return NextResponse.rewrite(url, { request: { headers }, status: 404 });
}

/** Next's own header for a per-request page. */
const NO_STORE = "private, no-cache, no-store, max-age=0, must-revalidate";

/**
 * A known product's clean URL goes to its cached twin, All Brands with `?q=` to its per-request
 * twin (lib/query-route.ts, issue 1274), a guide, author or showroom path that is not a published
 * one to its per-request twin (issue 1484). Every method, so a server action re-renders the same
 * route the page came from. The locale redirect next-intl decided (/en/… to /…) is kept, as a 308.
 */
async function catalogueRoute(
  request: NextRequest,
  intlResponse: NextResponse,
): Promise<NextResponse> {
  // English has no prefix for good, so the redirect is permanent (issue 1645); next-intl sends 307.
  if (intlResponse.headers.has("location")) {
    return new NextResponse(null, { status: 308, headers: intlResponse.headers });
  }
  const { pathname, searchParams } = request.nextUrl;
  const catalogue = catalogueRoutePath(
    pathname,
    searchParams,
    routing.locales,
    routing.defaultLocale,
    await getTopCategoryHandles(),
    productHandles(),
  );
  const content = catalogue
    ? null
    : contentRoutePath(
        pathname,
        routing.locales,
        routing.defaultLocale,
        knownGuides(),
        knownStores(),
      );
  const path = catalogue ?? content;
  if (!path) {
    const response = (await notFoundRoute(request)) ?? intlResponse;
    // next.config.ts lets the edge keep catalogue documents for 60 s (`edgeCacheRules`); a query
    // the page reads is never shared. This header wins over next.config's.
    if (hasPageQuery(searchParams)) {
      response.headers.set("Cache-Control", NO_STORE);
    }
    return response;
  }
  const url = request.nextUrl.clone();
  url.pathname = path;
  // The locale header next-intl sets on its own rewrites (its request config may read it).
  const headers = new Headers(request.headers);
  headers.set("X-NEXT-INTL-LOCALE", path.split("/")[1]!);
  const response = NextResponse.rewrite(url, { request: { headers } });
  // An unknown guide, author or showroom slug: never kept at the edge either (next.config's
  // `cmsEdgeCacheRules` would send s-maxage=600 on its 404). This header wins over next.config's.
  if (content) response.headers.set("Cache-Control", NO_STORE);
  return response;
}

/**
 * Lets Cloudflare answer with the old copy while it fetches a new one (issue 1098), on the page
 * types of `EDGE_STALE_PAGES` only. Only for a page load that may be shared: not a redirect, a
 * `no-store` answer (a preview, a session's own page) or a request of the App Router, which the
 * proxy tells by its fetch headers (see notFoundRoute). And only without any query, ad tags
 * included: Cloudflare keeps each query as a copy of its own, which a purge by URL never reaches.
 */
function allowStaleAtEdge(request: NextRequest, response: NextResponse): void {
  if (request.method !== "GET" && request.method !== "HEAD") return;
  if (response.headers.has("location") || response.headers.has("cache-control")) return;
  if (request.nextUrl.search) return;
  const dest = request.headers.get("sec-fetch-dest");
  if (dest && dest !== "document") return;
  if (!request.headers.get("accept")?.includes("text/html")) return;
  const page = edgePage(
    request.nextUrl.pathname,
    routing.locales,
    routing.defaultLocale,
    knownTopCategories(),
    categoryHandles(),
    productHandles(),
  );
  // Made while the backend is away: nothing purges it at the return, so the edge keeps it shortly.
  if (page && madeFromOldAnswers()) {
    response.headers.set("Cache-Control", EDGE_AWAY);
  } else if (page && edgeStalePages(process.env.EDGE_STALE_PAGES).has(page)) {
    response.headers.set(EDGE_STALE_HEADER, EDGE_STALE);
  }
}

export default async function proxy(request: NextRequest) {
  // The CMS container serves the CMS only (issue 1303, payload/enabled.ts), and runs Payload's own
  // server actions only: Next would run a shop action posted to /cms too (payload/action-ids.ts).
  if (process.env.PAYLOAD_ADMIN === "on") {
    const action = request.headers.get("next-action");
    if (
      !cmsContainerPath(request.nextUrl.pathname) ||
      (action !== null && !cmsActionIds().has(action))
    ) {
      return new NextResponse(null, { status: 404 });
    }
    if (uploadTooLarge(request.headers.get("content-length"))) {
      const bangla = request.cookies.get("cms-lng")?.value === "bn-BD";
      const message = fileTooLarge[bangla ? "bn-BD" : "en"];
      // The shape of Payload's own errors: the CMS shows the message.
      return NextResponse.json({ errors: [{ message }] }, { status: 413 });
    }
  }
  const production = isProductionHost(request.headers.get("host"), site.domains);
  const key = production && indexNowKeyFile(request.nextUrl.pathname, process.env.INDEXNOW_KEY);
  if (key) {
    return new NextResponse(key, { headers: { "content-type": "text/plain; charset=utf-8" } });
  }
  const plain = NO_LOCALE.test(request.nextUrl.pathname);
  // The twins of the catalogue routes are internal (issue 1274).
  if (!plain && isInternalPath(request.nextUrl.pathname, routing.locales)) {
    return new NextResponse(null, { status: 404 });
  }
  const response =
    (plain ? null : await banglaOff(request)) ??
    (plain ? null : await goneFromList(request)) ??
    (plain ? null : await redirectFromList(request)) ??
    (plain ? NextResponse.next() : await catalogueRoute(request, intl(request)));
  // Staging and previews must never be indexed (robots.txt also disallows them) until the
  // N5 pre-launch lock (issue 628) takes over.
  if (!production) {
    response.headers.set("X-Robots-Tag", "noindex, nofollow");
  }
  // A shop with a Meta pixel id saved (issue 558): the policy that also allows Meta's hosts, in
  // place of next.config's. Every visitor of the shop gets the same one (ADR 0006).
  if (production && !plain && (await metaPixelSaved())) {
    response.headers.set(
      "Content-Security-Policy",
      contentSecurityPolicy(site.domains, false, true),
    );
  }
  // An admin's theme preview (issue 358): whatever this browser gets is its own, never shared
  // by a cache, never indexed. These win over next.config's edge `s-maxage` rules.
  // The same for a staff member's CMS draft preview (issue 580), and for its routes and page
  // whoever asks (a visitor gets a 404 there, which must not be kept or indexed either).
  const cmsPreview = isCmsPreviewPath(request.nextUrl.pathname);
  if (hasPreviewCookie(request.cookies) || request.cookies.has(CMS_PREVIEW_COOKIE) || cmsPreview) {
    for (const [name, value] of Object.entries(PREVIEW_HEADERS)) response.headers.set(name, value);
    // Draft mode left over without its token (the token expired): end it, so this browser gets
    // cached pages again from the next request.
    // Not on the preview routes themselves: they set or clear it.
    if (
      request.cookies.has(BYPASS_COOKIE) &&
      !request.cookies.has(PREVIEW_COOKIE) &&
      !request.cookies.has(CMS_PREVIEW_COOKIE) &&
      !request.nextUrl.pathname.startsWith("/api/theme-preview") &&
      !request.nextUrl.pathname.startsWith("/api/cms-preview")
    ) {
      response.cookies.set({
        name: BYPASS_COOKIE,
        value: "",
        path: "/",
        httpOnly: true,
        secure: process.env.NODE_ENV !== "development",
        sameSite: "lax",
        maxAge: 0,
      });
    }
  }
  // Last: every `Cache-Control` above has been set by now.
  if (!plain) allowStaleAtEdge(request, response);
  return response;
}

export const config = {
  // Pages (no file extension), plus the API, robots.txt, the sitemaps and the feeds for the staging header.
  matcher: [
    "/((?!api|_next|_vercel|.*\\..*).*)",
    "/api/:path*",
    "/robots.txt",
    "/sitemap.xml",
    "/sitemaps/:path*",
    "/feeds/:path*",
    // Every CMS path, dotted ones too (/cms/x.y): the CMS container's action check must see them.
    "/cms/:path*",
    // The IndexNow key file (`/<key>.txt`, issue 523); other .txt paths pass straight through.
    "/:file([A-Za-z0-9-]{8,128}\\.txt)",
  ],
};
