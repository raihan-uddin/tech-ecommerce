// Cache tags (ADR 0006 §1). The revalidate route and Medusa/Payload hooks use the same names.
export const tags = {
  product: (handle: string) => `product:${handle}`,
  category: (handle: string) => `category:${handle}`,
  listing: "listing",
  settings: "settings",
  /** The admin redirect list. Static routes (sitemap, mega menu) cache it under this tag. */
  redirects: "redirects",
} as const;
