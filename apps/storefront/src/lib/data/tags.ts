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
  /**
   * The published Theme & Layout (issue 1454): palette, layout switches, logos, flags. Its own tag,
   * served stale while it refreshes, so the first visitor after a publish never waits for a render;
   * business details, delivery and payments stay on `settings`, which expires at once.
   */
  theme: "theme",
  /**
   * The same theme, dropped as well when a switch opened or closed whole pages (package builder,
   * wishlist, compare, Bangla site): expires at once, so nobody gets a 404 for a page just switched
   * on (issue 2529). A tag of its own: a later publish that only marks `theme` stale leaves it be.
   */
  themeSwitches: "theme-switches",
  /** Pages rendered while a backend read failed (last-good.ts): dropped when it answers again. */
  kept: "kept",
  /** The admin redirect list. Static routes (sitemap, mega menu) cache it under this tag. */
  redirects: "redirects",
  /** Ready-made package prices of the package builder hub (also dropped with `listing`). */
  builder: "builder",
  /** Published guides, authors and their images (issue 519). */
  cmsPosts: "cms:posts",
  /** Published info and policy pages (issue 530). */
  cmsPages: "cms:pages",
  /** The published mega menu and footer (issue 533). */
  cmsMenus: "cms:menus",
} as const;
