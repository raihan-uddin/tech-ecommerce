// Which hosts count as production (client.json `domains`). Everything else (staging, previews,
// localhost) is kept out of search engines until the N5 pre-launch lock (issue 628) takes over.

function hostname(host: string): string {
  return host.trim().toLowerCase().replace(/:\d+$/, "").replace(/\.$/, "");
}

/** True for a production domain or its www. form. Staging subdomains are not production. */
export function isProductionHost(
  host: string | null | undefined,
  domains: readonly string[],
): boolean {
  if (!host) return false;
  const h = hostname(host);
  return domains.some((d) => h === d || h === `www.${d}`);
}

/**
 * SITE_URL must point at a client domain or one of its subdomains (e.g. staging.<domain>).
 * Called at server start in production so a wrong canonical host can never ship.
 */
export function assertSiteUrl(siteUrl: string, domains: readonly string[]): void {
  let h: string;
  try {
    h = hostname(new URL(siteUrl).host);
  } catch {
    throw new Error(`SITE_URL "${siteUrl}" is not a valid URL`);
  }
  if (!domains.some((d) => h === d || h.endsWith(`.${d}`))) {
    throw new Error(
      `SITE_URL host "${h}" is not one of the client's domains (${domains.join(", ")}) or their subdomains`,
    );
  }
}
