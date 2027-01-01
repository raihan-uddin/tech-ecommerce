// Security headers for every response of the admin (issue 2308), set in next.config.ts.
// HSTS is not here: TLS ends at Cloudflare and Caddy sets it for every host (infra/caddy).

/** A bare host name only: anything else is left out of the policy. */
const HOST = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/;

/**
 * The admin loads nothing from another host but product photos: its scripts, styles and fonts are
 * its own, and it asks Medusa from its server, never from the browser. Photos come from the
 * client's own domains (media.<domain> on R2), the same hosts the storefront's image optimiser and
 * policy allow (apps/storefront/next.config.ts, `images.remotePatterns`). `domains` = the client's
 * domains (client.json), fixed at build. The App Router's inline bootstrap scripts and the theme's
 * inline <style> need 'unsafe-inline'; the policy still stops scripts, frames, form posts and
 * requests to any other host.
 */
export function contentSecurityPolicy(dev = false, domains: readonly string[] = []): string {
  const own = domains
    .map((d) => d.trim().toLowerCase())
    .filter((d) => HOST.test(d))
    .flatMap((d) => [` https://${d}`, ` https://*.${d}`])
    .join("");
  return [
    "default-src 'self'",
    // React and Turbopack use eval() in development only.
    `script-src 'self' 'unsafe-inline'${dev ? " 'unsafe-eval'" : ""}`,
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

export function securityHeaders(
  dev = false,
  domains: readonly string[] = [],
): { key: string; value: string }[] {
  return [
    { key: "Content-Security-Policy", value: contentSecurityPolicy(dev, domains) },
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
