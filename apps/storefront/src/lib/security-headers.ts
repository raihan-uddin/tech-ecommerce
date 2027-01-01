// Security headers for every storefront response (issue 34), set in next.config.ts. Node only.
// HSTS is not here: TLS ends at Cloudflare and Caddy sets it for every host (infra/caddy).

/** GA4 after consent: gtag.js loads from googletagmanager.com and sends to google-analytics.com. */
const GA_SCRIPT = "https://www.googletagmanager.com";
const GA_IMG = "https://www.googletagmanager.com https://*.google-analytics.com";
// Google's own list for GA4, plus analytics.google.com itself (a wildcard does not cover it).
const GA_CONNECT =
  "https://*.google-analytics.com https://analytics.google.com https://*.analytics.google.com https://*.googletagmanager.com";
/**
 * Meta Pixel (issue 558): fbevents.js and its per-pixel config load from connect.facebook.net;
 * events go to www.facebook.com/tr. Only in a shop with a pixel id saved in admin: next.config.ts
 * sets the policy without them, and the proxy replaces it with the wider one.
 */
const META_SCRIPT = " https://connect.facebook.net";
const META_EVENTS = " https://www.facebook.com";
/** Vimeo's player (issue 733), in its do-not-track mode, for a product video on Vimeo. */
const VIMEO = "https://player.vimeo.com";
/** Cloudflare Turnstile (issue 34): its script and challenge iframe, on pages with a protected form. */
const TURNSTILE = "https://challenges.cloudflare.com";
/** Cloudflare Web Analytics (cookieless): beacon.min.js from here, reports to /cdn-cgi/rum (self) or here. */
const CF_INSIGHTS_SCRIPT = "https://static.cloudflareinsights.com";
const CF_INSIGHTS_CONNECT = "https://cloudflareinsights.com";

/**
 * A static policy, because page HTML is cached at Cloudflare and must be the same for every
 * visitor (ADR 0006): a cached nonce would be replayed to everyone and protect nothing. The
 * price: the App Router's inline bootstrap scripts need 'unsafe-inline', so the policy does not
 * stop an injected inline script. It does stop scripts, frames, form posts and data leaving to
 * any host that is not listed. `domains` = the client's domains (media.<domain>).
 */
export function contentSecurityPolicy(
  domains: readonly string[],
  dev = false,
  metaPixel = false,
): string {
  const [metaScript, metaEvents] = metaPixel ? [META_SCRIPT, META_EVENTS] : ["", ""];
  const own = domains.flatMap((d) => [`https://${d}`, `https://*.${d}`]).join(" ");
  return [
    "default-src 'self'",
    // React and Turbopack use eval() in development only.
    `script-src 'self' 'unsafe-inline'${dev ? " 'unsafe-eval'" : ""} ${GA_SCRIPT}${metaScript} ${TURNSTILE} ${CF_INSIGHTS_SCRIPT}`,
    // next/image and the UI set style attributes.
    "style-src 'self' 'unsafe-inline'",
    `img-src 'self' data: blob: ${own} ${GA_IMG}${metaEvents}`,
    "font-src 'self' data:",
    `connect-src 'self' ${GA_CONNECT}${metaEvents} ${CF_INSIGHTS_CONNECT}`,
    // An uploaded product video (issue 733): an .mp4 from the shop or its media host only.
    `media-src 'self' ${own}`,
    // The product video (issue 907; Vimeo, issue 733): YouTube's privacy mode and Vimeo's player,
    // only once the shopper taps play; and the Turnstile challenge (issue 34).
    `frame-src https://www.youtube-nocookie.com ${VIMEO} ${TURNSTILE}`,
    "frame-ancestors 'none'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ].join("; ");
}

export function securityHeaders(
  domains: readonly string[],
  dev = false,
): { key: string; value: string }[] {
  return [
    { key: "Content-Security-Policy", value: contentSecurityPolicy(domains, dev) },
    { key: "X-Content-Type-Options", value: "nosniff" },
    // For browsers without frame-ancestors.
    { key: "X-Frame-Options", value: "DENY" },
    { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
    // No browsing-topics: current Chrome no longer knows it and logs a console error (issue 2400).
    {
      key: "Permissions-Policy",
      value: "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
    },
  ];
}
