// Published menus become the same category bar and footer columns the shop already renders
// (issue 533). A draft, or a language with no labels, leaves that part on the generated menu.

import type { CategoryNode } from "../catalog/categories.ts";
import type { MegaMenuData } from "../catalog/mega-menu.ts";
import { checkMenuTarget, type MenuCatalogue, type MenuLink } from "./menu-target.ts";

export interface StoredMenuLink {
  type?: string | null;
  value?: string | null;
}

export interface StoredMenuItem {
  label?: unknown;
  link?: StoredMenuLink | null;
  columns?:
    | {
        heading?: unknown;
        links?: { label?: unknown; link?: StoredMenuLink | null }[] | null;
      }[]
    | null;
}

export interface StoredMenu {
  _status?: string | null;
  megaItems?: StoredMenuItem[] | null;
  footerColumns?:
    | {
        heading?: unknown;
        links?: { label?: unknown; link?: StoredMenuLink | null }[] | null;
      }[]
    | null;
}

export interface CmsFooterColumn {
  title: string;
  /** Locale-free paths. The footer adds the language prefix. */
  links: { label: string; href: string }[];
}

export interface PresentedMenu {
  nav: { categories: CategoryNode[]; megaMenus: Record<string, MegaMenuData> } | null;
  footer: CmsFooterColumn[] | null;
}

function text(value: unknown, locale: "en" | "bn"): string {
  if (typeof value === "string") return locale === "en" ? value.trim() : "";
  if (!value || typeof value !== "object") return "";
  const picked = (value as Record<string, unknown>)[locale];
  return typeof picked === "string" ? picked.trim() : "";
}

function asLink(raw: StoredMenuLink | null | undefined): MenuLink {
  return { type: raw?.type ?? "", value: raw?.value ?? "" };
}

function presentFooter(
  columns: StoredMenu["footerColumns"],
  locale: "en" | "bn",
  index: MenuCatalogue,
): CmsFooterColumn[] | null {
  const out: CmsFooterColumn[] = [];
  for (const column of columns ?? []) {
    const title = text(column.heading, locale);
    if (!title) continue;
    const links: CmsFooterColumn["links"] = [];
    for (const row of column.links ?? []) {
      const label = text(row.label, locale);
      if (!label) continue;
      const target = checkMenuTarget(asLink(row.link), index);
      if (!target.ok) continue;
      links.push({ label, href: target.path });
    }
    if (links.length) out.push({ title, links });
  }
  return out.length ? out : null;
}

/**
 * `toHref` localises mega-menu links, which the header prints as given. Category paths stay
 * locale-free because the header and the mobile menu add the prefix themselves.
 */
export function presentMenu(
  doc: StoredMenu | null | undefined,
  locale: "en" | "bn",
  index: MenuCatalogue,
  toHref: (path: string) => string,
): PresentedMenu | null {
  if (!doc || doc._status !== "published") return null;
  const categories: CategoryNode[] = [];
  const megaMenus: Record<string, MegaMenuData> = {};

  (doc.megaItems ?? []).forEach((item, i) => {
    const name = text(item.label, locale);
    if (!name) return;
    const own = checkMenuTarget(asLink(item.link), index);
    if (!own.ok) return;
    const id = `cms-menu-${i}`;
    const children: CategoryNode[] = [];
    const columns: MegaMenuData["columns"] = [];
    (item.columns ?? []).forEach((column, c) => {
      const heading = text(column.heading, locale);
      if (!heading) return;
      const links: MegaMenuData["columns"][number]["links"] = [];
      (column.links ?? []).forEach((row, l) => {
        const label = text(row.label, locale);
        if (!label) return;
        const target = checkMenuTarget(asLink(row.link), index);
        if (!target.ok) return;
        const childId = `${id}-${c}-${l}`;
        children.push({
          id: childId,
          handle: childId,
          name: label,
          path: target.path,
          featured: false,
          children: [],
        });
        links.push({ label, href: toHref(target.path) });
      });
      if (links.length) columns.push({ id: `${id}-col-${c}`, heading, links });
    });
    categories.push({
      id,
      handle: id,
      name,
      path: own.path,
      featured: false,
      children,
    });
    if (columns.length) {
      megaMenus[id] = {
        columns,
        promo: null,
        summary: "",
        totalProducts: 0,
        brandCount: 0,
      };
    }
  });

  const nav = categories.length ? { categories, megaMenus } : null;
  const footer = presentFooter(doc.footerColumns, locale, index);
  if (!nav && !footer) return null;
  return { nav, footer };
}
