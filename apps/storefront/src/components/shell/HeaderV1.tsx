import { cx, formatNumber } from "@technova/ui";
import { IconChevronRight, IconCpu, IconGift, IconMenu } from "@technova/ui/icons";
import type { Locale } from "next-intl";
import { href, type CategoryNode } from "../../lib/catalog/categories.ts";
import type { MegaMenuData } from "../../lib/catalog/mega-menu.ts";
import { routes } from "../../lib/routes.ts";
import { CategoryIcon } from "../CategoryIcon.tsx";
import { BrowseMenuLazy } from "./BrowseMenuLazy.tsx";
import type { HeaderT } from "./Header.tsx";

const focus =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";
const NAV_ID = "browse-nav";
/** Top categories shown as plain links beside the button (fewer on narrower desktops). */
const QUICK_LINKS = 5;

/**
 * Header V1 category bar (Figma 12:3164, issue 363): a brand-colour bar with the "Browse
 * categories" button, the first top categories as plain links, then Offers and the Package
 * Builder while they are on. The button opens a vertical mega menu: every top category in a list
 * on the left, and the hovered or focused one's grouped sub-categories and promo tile on the
 * right (the same data as the v2 mega menu). The first category's panel shows until another is
 * picked. Server-rendered; BrowseMenu adds the open / close behaviour.
 */
export function BrowseCategoriesBar({
  locale,
  t,
  categories,
  megaMenus,
  offers,
  builder,
  scrimId,
}: {
  locale: Locale;
  t: HeaderT;
  categories: CategoryNode[];
  megaMenus?: Record<string, MegaMenuData> | undefined;
  offers: boolean;
  builder: boolean;
  scrimId: string;
}) {
  const barLink = cx(
    "flex min-h-11 items-center gap-2 rounded-sm px-2.5 text-body font-medium whitespace-nowrap text-brand-on-primary hover:underline",
    "focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-on-primary",
  );
  const caption = "text-caption font-semibold uppercase [:lang(bn)_&]:normal-case";
  // The open panel: by the script (data-open), or without JS by hover and focus-within. Closed
  // it is display:none, so nothing in it can be clicked or reached with Tab.
  const shown = cx(
    "group-data-open/browse:block",
    "in-[nav:not([data-enhanced])]:group-focus-within/browse:block",
    "in-[nav:not([data-enhanced])]:group-hover/browse:block",
  );
  // A category's sub-panel: while its row is hovered or focused, and the first one while no row
  // is. Hidden ones are display:none too.
  const subShown = cx(
    "group-hover/cat:flex group-focus-within/cat:flex",
    "[ul:not(:has(>li:hover,>li:focus-within))>li:first-child>&]:flex",
  );
  return (
    <div className="relative z-30 bg-brand-primary max-lg:hidden">
      {/* The panel spans the content width: it is placed against this row, not the nav. */}
      <div className="relative mx-auto flex max-w-page items-stretch px-gutter">
        <nav id={NAV_ID} aria-label={t("mainNav")} className="group/browse flex">
          <button
            type="button"
            data-browse-trigger
            // No aria-expanded in the HTML: without JS hover and focus open the panel, so the state
            // would be wrong. BrowseMenu adds it when it takes over.
            aria-controls={`${NAV_ID}-panel`}
            className={cx(
              "flex min-h-11 w-65 cursor-pointer items-center gap-2.5 bg-brand-primary-dark px-4 text-body font-semibold text-brand-on-primary",
              "focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-on-primary",
            )}
          >
            <IconMenu size={18} />
            {t("browseCategories")}
          </button>
          <div
            id={`${NAV_ID}-panel`}
            data-browse-panel
            className={cx(
              "absolute inset-x-gutter top-full z-30 hidden overflow-hidden rounded-b-tile bg-surface-card shadow-overlay",
              shown,
            )}
          >
            <ul className="flex min-h-114 w-65 flex-col bg-surface-page py-2">
              {categories.map((c) => {
                const menu = megaMenus?.[c.id];
                const columns = menu?.columns.length
                  ? menu.columns
                  : c.children.length
                    ? [
                        {
                          id: `${c.id}-cats`,
                          heading: t("megaCategories"),
                          links: c.children.map((s) => ({
                            label: s.name,
                            href: href(s.path, locale),
                            count: undefined,
                          })),
                        },
                      ]
                    : [];
                return (
                  <li key={c.id} className="group/cat">
                    <a
                      href={href(c.path, locale)}
                      className={cx(
                        "flex min-h-10 items-center gap-3 border-s-3 border-transparent px-4 text-body font-medium text-fg-primary",
                        "group-hover/cat:border-brand-primary group-hover/cat:bg-surface-card group-hover/cat:text-brand-primary-text",
                        "group-focus-within/cat:border-brand-primary group-focus-within/cat:bg-surface-card group-focus-within/cat:text-brand-primary-text",
                        "focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus-ring",
                      )}
                    >
                      <span aria-hidden="true" className="text-fg-secondary">
                        <CategoryIcon name={c.icon} size={18} />
                      </span>
                      <span className="min-w-0 flex-1 truncate">{c.name}</span>
                      {columns.length ? (
                        <IconChevronRight size={14} className="shrink-0 text-fg-muted" />
                      ) : null}
                    </a>
                    {columns.length ? (
                      <div
                        role="group"
                        aria-label={c.name}
                        className={cx(
                          "absolute start-65 end-0 top-0 hidden h-full gap-8 overflow-y-auto px-8 py-7",
                          subShown,
                        )}
                      >
                        <div className="grid min-w-0 flex-1 grid-cols-3 content-start gap-x-8 gap-y-6">
                          {columns.map((col) => (
                            <div key={col.id} className="flex min-w-0 flex-col gap-2.5">
                              <p className={cx(caption, "text-fg-muted")}>{col.heading}</p>
                              <ul className="flex flex-col gap-2">
                                {col.links.map((link) => (
                                  <li key={link.href} className="flex">
                                    <a
                                      href={link.href}
                                      className={cx(
                                        "flex min-w-0 items-center gap-1.5 rounded-xs text-body text-fg-secondary hover:text-brand-primary-text",
                                        focus,
                                      )}
                                    >
                                      <span className="min-w-0">{link.label}</span>
                                      {link.count === undefined ? null : (
                                        <>
                                          <span className="sr-only">
                                            {t("megaLinkCount", {
                                              count: link.count,
                                              n: formatNumber(link.count),
                                            })}
                                          </span>
                                          <span
                                            aria-hidden="true"
                                            className="shrink-0 text-caption text-fg-muted tabular-nums"
                                          >
                                            {formatNumber(link.count)}
                                          </span>
                                        </>
                                      )}
                                    </a>
                                  </li>
                                ))}
                              </ul>
                            </div>
                          ))}
                          <a
                            href={href(c.path, locale)}
                            className={cx(
                              "col-span-full inline-flex items-center gap-1.5 justify-self-start rounded-xs text-body font-semibold text-brand-primary-text hover:underline",
                              focus,
                            )}
                          >
                            {t("showAll", { category: c.name })}
                            <IconChevronRight size={14} />
                          </a>
                        </div>
                        {menu?.promo ? (
                          <div className="relative flex w-mega-promo-w shrink-0 flex-col items-start gap-2.5 self-start rounded-xl bg-brand-accent-soft p-5 has-[a:focus-visible]:outline-2 has-[a:focus-visible]:outline-offset-2 has-[a:focus-visible]:outline-focus-ring">
                            <span aria-hidden="true" className="text-brand-accent-text">
                              <CategoryIcon name={menu.promo.icon} size={36} />
                            </span>
                            {menu.promo.eyebrow ? (
                              <p className={cx(caption, "text-brand-accent-text")}>
                                {menu.promo.eyebrow}
                              </p>
                            ) : null}
                            <p className="text-lead font-semibold text-fg-primary">
                              {menu.promo.title}
                            </p>
                            {menu.promo.subtitle ? (
                              <p className="text-caption text-fg-secondary">
                                {menu.promo.subtitle}
                              </p>
                            ) : null}
                            <a
                              href={menu.promo.cta.href}
                              className="inline-flex min-h-10 items-center rounded-md bg-brand-accent px-4 text-body font-semibold text-brand-on-accent outline-none after:absolute after:inset-0 after:rounded-xl"
                            >
                              {menu.promo.cta.label}
                            </a>
                          </div>
                        ) : null}
                      </div>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </div>
          <BrowseMenuLazy navId={NAV_ID} scrimId={scrimId} />
        </nav>
        <ul className="flex min-w-0 flex-1 items-center gap-0.5 ps-2">
          {categories.slice(0, QUICK_LINKS).map((c, i) => (
            // Fewer quick links below xl, so the bar never wraps.
            <li key={c.id} className={i >= 3 ? "max-xl:hidden" : undefined}>
              <a href={href(c.path, locale)} className={barLink}>
                {c.name}
              </a>
            </li>
          ))}
          <li className="flex-1" aria-hidden="true" />
          {offers ? (
            <li>
              <a href={href(routes.offers, locale)} className={barLink}>
                <IconGift size={18} />
                {t("offersDeals")}
              </a>
            </li>
          ) : null}
          {builder ? (
            <li>
              <a href={href(routes.builder, locale)} className={barLink}>
                <IconCpu size={18} />
                {t("builder")}
              </a>
            </li>
          ) : null}
        </ul>
      </div>
    </div>
  );
}
