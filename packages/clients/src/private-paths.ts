// The one list of private addresses: pages and API paths whose address carries a code, a token or
// an id that stands for its holder. The storefront loads no third-party tag on such a page
// (lib/consent.ts) and the backend writes the address to its log without that part
// (lib/request-log.ts). infra/caddy/Caddyfile masks the same paths in its own log lines.

/** Page paths, after the optional locale prefix. */
const PRIVATE_PAGE =
  /^(?:\/[a-z]{2})?\/(?:account\/(?:reset-password|confirm-email|add-email)|email-preferences|b\/[^/]+)\/?$/i;

/** Whether this page's address must stay out of analytics. */
export const isPrivatePage = (pathname: string | null | undefined): boolean =>
  PRIVATE_PAGE.test(pathname ?? "");

/** The path segment to hide follows one of these; a full address may stand in front. */
const PRIVATE_SEGMENT =
  /^((?:https?:\/\/[^/?#]+)?(?:(?:\/[a-z]{2})?\/b|\/store\/builder(?:\/cctv)?\/share|\/store\/carts)\/)[^/?#]+/i;

/**
 * An address as it may be written to a log: without its query string (tokens, search terms) and
 * without the private part of its path.
 */
export const maskAddress = (address: string): string =>
  address.replace(/[?#].*$/s, "?…").replace(PRIVATE_SEGMENT, "$1…");
