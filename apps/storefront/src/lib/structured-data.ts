import type { BusinessSettings } from "./data/settings.ts";

// Home page JSON-LD (technical-seo-spec §4, #263): Organization and WebSite.
// Contact details come from admin settings (#367) only; missing ones are left out.

export function organizationJsonLd({
  name,
  origin,
  logo,
  settings,
}: {
  name: string;
  origin: string;
  /** Absolute logo URL. */
  logo: string;
  settings: BusinessSettings | null;
}) {
  const sameAs = Object.values(settings?.social ?? {}).filter((u): u is string => !!u);
  const email = settings?.emails?.support ?? settings?.emails?.info;
  return {
    "@context": "https://schema.org",
    "@type": "Organization",
    name,
    url: origin,
    logo,
    ...(settings?.legal_name ? { legalName: settings.legal_name } : {}),
    ...(settings?.hotline || email
      ? {
          contactPoint: {
            "@type": "ContactPoint",
            contactType: "customer service",
            ...(settings?.hotline ? { telephone: settings.hotline } : {}),
            ...(email ? { email } : {}),
          },
        }
      : {}),
    ...(sameAs.length ? { sameAs } : {}),
  };
}

/**
 * WebSite with the site name (Google's site-name source). No SearchAction: Google retired the
 * sitelinks search box, and #263 asks not to promise one.
 */
export function websiteJsonLd({ name, home }: { name: string; home: string }) {
  return { "@context": "https://schema.org", "@type": "WebSite", name, url: home };
}
