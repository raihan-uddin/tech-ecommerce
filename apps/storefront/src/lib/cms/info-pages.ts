// The info and policy pages staff edit in the CMS (issues 530, 250). One list for every
// client: the slug is the URL, and the English name is only the label of an empty draft.
// Wording comes from that client's own Markdown, never from here.

export const PAGE_TYPES = ["policy", "about", "contact", "faq", "help", "info"] as const;

export type PageType = (typeof PAGE_TYPES)[number];

export interface InfoPage {
  slug: string;
  pageType: PageType;
  /** Admin label when the client has no file yet. Not shown on the site until staff publish. */
  title: string;
}

/**
 * F-45 sidebar order, then the other info pages the shop already serves.
 * Issue 530 also lists refund, payment, EMI, reward points, cookies and corporate sales.
 */
export const INFO_PAGES: readonly InfoPage[] = [
  { slug: "terms", pageType: "policy", title: "Terms and conditions" },
  { slug: "privacy", pageType: "policy", title: "Privacy policy" },
  { slug: "returns", pageType: "policy", title: "Return and replacement" },
  { slug: "refund", pageType: "policy", title: "Refund policy" },
  { slug: "warranty", pageType: "policy", title: "Warranty" },
  { slug: "delivery", pageType: "policy", title: "Delivery information" },
  { slug: "payment-terms", pageType: "policy", title: "Payment terms" },
  { slug: "emi-terms", pageType: "policy", title: "EMI terms" },
  { slug: "reward-points", pageType: "policy", title: "Reward points" },
  { slug: "cookie-policy", pageType: "policy", title: "Cookie policy" },
  { slug: "about", pageType: "about", title: "About us" },
  { slug: "contact", pageType: "contact", title: "Contact" },
  { slug: "corporate-sales", pageType: "info", title: "Corporate sales" },
  { slug: "how-to-buy", pageType: "info", title: "How to buy" },
  { slug: "faq", pageType: "faq", title: "FAQ" },
  { slug: "help", pageType: "help", title: "Help" },
  { slug: "track-order", pageType: "info", title: "Track your order" },
];

const bySlug = new Map(INFO_PAGES.map((page) => [page.slug, page]));

export function infoPage(slug: string): InfoPage | undefined {
  return bySlug.get(slug);
}

/** Policy pages in the F-45 side menu. */
export const POLICY_SLUGS: readonly string[] = INFO_PAGES.filter(
  (page) => page.pageType === "policy",
).map((page) => page.slug);

export function isInfoSlug(slug: string): boolean {
  return bySlug.has(slug);
}
