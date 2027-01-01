// Security headers for every response of the admin (issue 2308). The Content-Security-Policy is
// made per request in src/proxy.ts (issue 2322); the others are set in next.config.ts.
// HSTS is not here: TLS ends at Cloudflare and Caddy sets it for every host (infra/caddy).

/** A bare host name only: anything else is left out of the policy. */
const HOST = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/;

/** Base64, as `makeNonce` makes it: nothing else may reach the header. */
const NONCE = /^[A-Za-z0-9+/]{16,}={0,2}$/;

/** A fresh, unguessable nonce for one response (128 random bits). */
export function makeNonce(): string {
  return Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString("base64");
}

/**
 * The admin loads nothing from another host but product photos: its scripts, styles and fonts are
 * its own, and it asks Medusa from its server, never from the browser. Photos come from the
 * client's own domains (media.<domain> on R2), the same hosts the storefront's image optimiser and
 * policy allow (apps/storefront/next.config.ts, `images.remotePatterns`). `domains` = the client's
 * domains (client.json), fixed at build.
 *
 * Scripts run only with this response's nonce: Next reads it from the request's policy and puts
 * it on its own bootstrap and inline scripts, and 'strict-dynamic' lets those load the page's
 * chunks. A script injected into the page has no nonce and does not run. Every page is rendered
 * per request, so no cached page carries an old nonce. The theme's inline <style> still needs
 * 'unsafe-inline' for styles.
 */
export function contentSecurityPolicy(
  nonce: string,
  dev = false,
  domains: readonly string[] = [],
): string {
  if (!NONCE.test(nonce)) throw new Error("Content-Security-Policy: the nonce is not base64");
  const own = domains
    .map((d) => d.trim().toLowerCase())
    .filter((d) => HOST.test(d))
    .flatMap((d) => [` https://${d}`, ` https://*.${d}`])
    .join("");
  return [
    "default-src 'self'",
    // React and Turbopack use eval() in development only.
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${dev ? " 'unsafe-eval'" : ""}`,
    "style-src 'self' 'unsafe-inline'",
    `img-src 'self' data: blob:${own}`,
    "font-src 'self' data:",
    "connect-src 'self'",
    "frame-ancestors 'none'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ].join("; ");
}

/** The headers that are the same on every response (set in next.config.ts). */
export function securityHeaders(): { key: string; value: string }[] {
  return [
    { key: "X-Content-Type-Options", value: "nosniff" },
    // For browsers without frame-ancestors.
    { key: "X-Frame-Options", value: "DENY" },
    // Admin addresses (order and customer ids) never leave in a Referer.
    { key: "Referrer-Policy", value: "no-referrer" },
    // No browsing-topics: current Chrome no longer knows it and logs a console error (issue 2400).
    {
      key: "Permissions-Policy",
      value: "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
    },
  ];
}
