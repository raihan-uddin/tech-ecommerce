// Cache tags (ADR 0006 §1). The revalidate route and Medusa/Payload hooks use the same names.
export const tags = {
  product: (handle: string) => `product:${handle}`,
  category: (handle: string) => `category:${handle}`,
  listing: "listing",
  /**
   * Shared catalogue data every page reads (category tree, brands, filter pages, the product
   * index for the menu and sitemaps): no prices. Dropped with `listing`, but served stale while
   * it refreshes, so a render after a product edit never waits for the whole catalogue (#1098).
   */
  catalog: "catalog",
  settings: "settings",
  /** The admin redirect list. Static routes (sitemap, mega menu) cache it under this tag. */
  redirects: "redirects",
  /** Ready-made package prices of the package builder hub (also dropped with `listing`). */
  builder: "builder",
  /** Published guides, authors and their images (issue 519). */
  cmsPosts: "cms:posts",
} as const;
