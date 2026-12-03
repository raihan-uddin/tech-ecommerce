import type { BusinessSettings } from "./data/settings.ts";

// Home page JSON-LD (technical-seo-spec §4, #263): Organization and WebSite + SearchAction.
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

/** `home` and `search` are absolute URLs in the page's locale. */
export function websiteJsonLd({
  name,
  home,
  search,
}: {
  name: string;
  home: string;
  search: string;
}) {
  return {
    "@context": "https://schema.org",
    "@type": "WebSite",
    name,
    url: home,
    potentialAction: {
      "@type": "SearchAction",
      target: { "@type": "EntryPoint", urlTemplate: `${search}?q={search_term_string}` },
      "query-input": "required name=search_term_string",
    },
  };
}
