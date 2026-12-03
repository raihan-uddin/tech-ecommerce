import { assertSiteUrl } from "./lib/hosts.ts";
import { site, siteUrl } from "./lib/site.ts";

// Production start-up check: SITE_URL must be a client domain or a subdomain of one.
if (process.env.NODE_ENV === "production") {
  try {
    assertSiteUrl(siteUrl(), site.domains);
  } catch (err) {
    // Next.js would keep running and answer every request with 500; exit so the container
    // restarts and the misconfiguration is visible.
    console.error(err);
    process.exit(1);
  }
}
