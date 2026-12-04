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
 * FAQPage for the /faq page (#527). Google requires every question and answer to be visible on
 * the page, which the accordion guarantees (all answers are in the HTML). `answerHtml` may use
 * only the tags Google allows (p, ul, ol, li, strong, em, a, br, h1-h6).
 */
export function faqPageJsonLd(items: { question: string; answerHtml: string }[]) {
  return {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: items.map((i) => ({
      "@type": "Question",
      name: i.question,
      acceptedAnswer: { "@type": "Answer", text: i.answerHtml },
    })),
  };
}

/**
 * WebSite with the site name (Google's site-name source). No SearchAction: Google retired the
 * sitelinks search box, and #263 asks not to promise one.
 */
export function websiteJsonLd({ name, home }: { name: string; home: string }) {
  return { "@context": "https://schema.org", "@type": "WebSite", name, url: home };
}
