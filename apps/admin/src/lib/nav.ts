import { OLD_ADMIN, SHELL } from "./messages.ts";

export type RailItem = {
  id: string;
  label: string;
  href: string;
  /** Medusa menu path. Hidden when this path is in hidden_menu. */
  menu?: string;
  external?: boolean;
  /** Shown only to a role with all these rights (the screen asks again; the API decides). */
  permissions?: readonly string[];
  /**
   * No screen here yet: the Medusa admin page that does the job (`/orders` → admin.<domain>/app/
   * orders). The rail opens it in a new tab (issue 384, "fallback link").
   */
  old?: string;
  /** Set by `withFallbacks`: this link opens the old admin. */
  oldAdmin?: boolean;
};

/**
 * The floating rail (B01). Items with `menu` follow GET /admin/me/permissions
 * hidden_menu, which is the launch admin's menu table. The rest are visible
 * to every signed-in person until those modules have a route of their own.
 * Hiding is not a check: each real screen asks for its own right (readStaff),
 * and the API refuses what a role may not do.
 */
export const RAIL: readonly RailItem[] = [
  { id: "home", label: "Home", href: "/" },
  {
    id: "orders",
    label: "Orders",
    href: "/orders",
    menu: "/order-queue",
  },
  { id: "catalogue", label: "Catalogue", href: "/catalogue", menu: "/products" },
  {
    id: "prices",
    label: "Prices",
    href: "/catalogue/prices",
    menu: "/products",
    permissions: ["prices.view", "catalogue.view"],
  },
  // Campaigns and flash deals are price lists: prices.view with cost.view, as on the API. Coupons,
  // Owner only, are a tab of it.
  {
    id: "promotions",
    label: "Promotions",
    href: "/promotions",
    menu: "/price-lists",
    permissions: ["prices.view", "cost.view"],
  },
  { id: "automations", label: "Automations", href: "/automations" },
  { id: "site-editor", label: "Site editor", href: "/site-editor" },
  { id: "seo", label: "SEO & growth", href: "/seo", menu: "/seo", old: "/seo" },
  {
    id: "customers",
    label: "Customers",
    href: "/customers",
    menu: "/customers",
  },
  {
    id: "reviews",
    label: "Reviews & Q&A",
    href: "/reviews",
    menu: "/reviews",
    permissions: ["reviews.moderate"],
  },
  // The sales report (issue 452): Owner, Manager and Accounts, as on the API.
  { id: "insights", label: "Insights", href: "/insights", permissions: ["reports.view"] },
  {
    id: "apps",
    label: "Apps",
    href: "/apps",
    // Its own screen (issue 576); keys are still set in the old admin, which the cards link to.
    menu: "/settings/business",
  },
  {
    id: "settings",
    label: "Settings",
    href: "/settings",
    menu: "/settings/store",
    old: "/settings",
  },
];

export function visibleRail(
  hidden: readonly string[],
  permissions: readonly string[] = [],
): RailItem[] {
  const blocked = new Set(hidden);
  return RAIL.filter(
    (item) =>
      (!item.menu || !blocked.has(item.menu)) &&
      (item.permissions ?? []).every((right) => permissions.includes(right)),
  );
}

/** The rail item of this page: the one whose address matches it most closely. */
export function currentItem(items: readonly RailItem[], path: string): string | null {
  const hits = items.filter(
    (item) =>
      !item.external &&
      (item.href === "/" ? path === "/" : path === item.href || path.startsWith(`${item.href}/`)),
  );
  return hits.sort((a, b) => b.href.length - a.href.length)[0]?.id ?? null;
}

/**
 * A page of the Medusa admin, which stays at admin.<domain> during the switch-over (issue 384), or
 * null without a valid host. `path` is the admin's own path, such as `/orders`.
 */
export function oldAdminPage(storeHost: string, path: string): string | null {
  if (!/^[a-z0-9.-]+$/.test(storeHost) || storeHost.includes("..")) return null;
  return `https://admin.${storeHost}/app${path}`;
}

/**
 * The rail with each item that has no screen here pointing at its old-admin page, in a new tab.
 * Without a valid host the item keeps its own page, which says where the job is done.
 */
export function withFallbacks(items: readonly RailItem[], storeHost: string): RailItem[] {
  return items.map((item) => {
    const href = item.old ? oldAdminPage(storeHost, item.old) : null;
    return href ? { ...item, href, external: true, oldAdmin: true } : item;
  });
}

/** Payload's admin is served on admin.<domain> only (infra/caddy/Caddyfile), never on the shop's address. */
export function siteEditorHref(storeHost: string): string | null {
  if (!/^[a-z0-9.-]+$/.test(storeHost)) return null;
  return `https://admin.${storeHost}/cms`;
}

/**
 * Whether the CMS runs on this install: the server's COMPOSE_PROFILES names `cms` (issue 590). Read
 * only, at request time; switching it is the owner's (docs/runbooks/new-admin.md). Missing or
 * empty is off.
 */
export function cmsOn(profiles: string | undefined): boolean {
  return (profiles ?? "").split(",").some((name) => name.trim() === "cms");
}

/**
 * The rail's "Content (CMS)": Payload's admin on admin.<domain>/cms, in a new tab (issue 590).
 * Only while the CMS runs, and for a role that may see content; Payload asks for its own sign-in.
 */
export function withContent(
  items: readonly RailItem[],
  storeHost: string,
  cms: boolean,
  permissions: readonly string[],
): RailItem[] {
  const href = siteEditorHref(storeHost);
  if (!cms || !href || !permissions.includes("content.view")) return [...items];
  const item: RailItem = { id: "content", label: "Content (CMS)", href, external: true };
  const at = items.findIndex((i) => i.id === "site-editor");
  return at < 0 ? [...items, item] : [...items.slice(0, at + 1), item, ...items.slice(at + 1)];
}

/** A ⌘K entry that opens a page: a rail item, a sub-page or an action (issue 2360). */
export type PaletteEntry = {
  id: string;
  label: string;
  href: string;
  /** Where it lives, shown beside the label ("Catalogue"). */
  section?: string;
  kind: "page" | "action";
  external?: boolean;
  /** The rail icon it uses. */
  icon: string;
};

type Extra = Omit<PaletteEntry, "kind"> & {
  kind: PaletteEntry["kind"];
  /** The rail item it belongs to: hidden with it. */
  parent: string;
  requires: readonly string[];
};

/** Sub-pages and actions. Each needs every right in `requires`; the API still decides. */
const A = SHELL.palette.actions;

const EXTRAS: readonly Extra[] = [
  {
    id: "shipments",
    label: A.shipments,
    href: "/orders/shipments",
    section: A.orders,
    kind: "page",
    icon: "orders",
    parent: "orders",
    requires: ["orders.view"],
  },
  {
    id: "courier-performance",
    label: A.courierPerformance,
    href: "/orders/shipments/performance",
    section: A.orders,
    kind: "page",
    icon: "orders",
    parent: "orders",
    requires: ["orders.view"],
  },
  {
    id: "products",
    label: A.products,
    href: "/catalogue",
    section: A.catalogue,
    kind: "page",
    icon: "catalogue",
    parent: "catalogue",
    requires: ["catalogue.view"],
  },
  {
    id: "brands",
    label: A.brands,
    href: "/catalogue/brands",
    section: A.catalogue,
    kind: "page",
    icon: "catalogue",
    parent: "catalogue",
    requires: ["catalogue.view"],
  },
  {
    id: "new-product",
    label: A.newProduct,
    href: "/catalogue/products/new",
    section: A.catalogue,
    kind: "action",
    icon: "catalogue",
    parent: "catalogue",
    requires: ["catalogue.edit", "prices.edit"],
  },
  {
    id: "categories",
    label: A.categories,
    href: "/catalogue/categories",
    section: A.catalogue,
    kind: "page",
    icon: "catalogue",
    parent: "catalogue",
    requires: ["catalogue.view"],
  },
  {
    id: "no-price",
    label: A.noPrice,
    href: "/catalogue?noprice=1",
    section: A.catalogue,
    kind: "action",
    icon: "catalogue",
    parent: "catalogue",
    requires: ["catalogue.view"],
  },
  {
    id: "drafts",
    label: A.drafts,
    href: "/catalogue?tab=draft",
    section: A.catalogue,
    kind: "action",
    icon: "catalogue",
    parent: "catalogue",
    requires: ["catalogue.view"],
  },
  {
    id: "out-of-stock",
    label: A.outOfStock,
    href: "/catalogue?tab=out_of_stock",
    section: A.catalogue,
    kind: "action",
    icon: "catalogue",
    parent: "catalogue",
    requires: ["catalogue.view", "stock.view"],
  },
  {
    id: "new-campaign",
    label: A.newCampaign,
    href: "/promotions/campaigns/new",
    section: A.promotions,
    kind: "action",
    icon: "promotions",
    parent: "promotions",
    requires: ["prices.edit", "cost.view"],
  },
  {
    id: "flash-deals",
    label: A.flashDeals,
    href: "/promotions?tab=flash",
    section: A.promotions,
    kind: "page",
    icon: "promotions",
    parent: "promotions",
    requires: ["prices.view", "cost.view"],
  },
];

/** What ⌘K offers: the visible rail, then the sub-pages and actions the role's rights allow. */
export function paletteEntries(
  rail: readonly RailItem[],
  permissions: readonly string[],
): PaletteEntry[] {
  const has = new Set(permissions);
  const shown = new Set(rail.map((item) => item.id));
  return [
    ...rail.map((item): PaletteEntry => ({
      id: item.id,
      label: item.label,
      href: item.href,
      kind: "page",
      icon: item.id,
      ...(item.external ? { external: true } : {}),
      ...(item.oldAdmin ? { section: OLD_ADMIN.section } : {}),
    })),
    ...EXTRAS.filter((e) => shown.has(e.parent) && e.requires.every((r) => has.has(r))).map(
      (e): PaletteEntry => ({
        id: e.id,
        label: e.label,
        href: e.href,
        kind: e.kind,
        icon: e.icon,
        ...(e.section ? { section: e.section } : {}),
      }),
    ),
  ];
}
