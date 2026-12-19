import { cx, formatNumber, Logo, type LogoSet } from "@technova/ui";
import {
  IconCart,
  IconChevronDown,
  IconChevronRight,
  IconCompare,
  IconCpu,
  IconGift,
  IconHeadset,
  IconHeart,
  IconMapPin,
  IconMenu,
  IconPhone,
  IconSearch,
  IconTruck,
  IconUser,
} from "@technova/ui/icons";
import type { HeaderVariant } from "@technova/clients/settings";
import type { Locale } from "next-intl";
import type { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";
import { href, type CategoryNode } from "../../lib/catalog/categories.ts";
import type { MegaMenuData } from "../../lib/catalog/mega-menu.ts";
import { hasContentPage } from "../../lib/content.ts";
import { accountsLive, routes } from "../../lib/routes.ts";
import { CategoryIcon } from "../CategoryIcon.tsx";
import { MegaMenuEscape } from "./MegaMenuEscape.tsx";
import { CartLink } from "./CartLink.tsx";
import { MenuButton } from "./MenuButton.tsx";
import { SearchCategory } from "./SearchCategory.tsx";
import { SearchSuggest } from "./SearchSuggest.tsx";
import { SignedIn } from "./SignedIn.tsx";
import { WishlistLink } from "./WishlistLink.tsx";
import { CompareLink } from "./CompareLink.tsx";

export type HeaderT = Awaited<ReturnType<typeof getTranslations<"header">>>;

const focus =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";
const NAV_ID = "category-nav";
const SCRIM_ID = "category-nav-scrim";

export interface HeaderProps {
  locale: Locale;
  t: HeaderT;
  name: string;
  logo: LogoSet;
  categories: CategoryNode[];
  /** Grouped mega menu columns, counts, brands and optional promo tile per top category (F-07b). */
  megaMenus?: Record<string, MegaMenuData> | undefined;
  /** From business settings (issue 367); hidden when not set. */
  hotline?: string | undefined;
  tagline?: string | undefined;
  /** Settings publish a showroom address in this locale: the Store Locator link shows. */
  stores: boolean;
  /** Something runs on /offers (a live campaign, flash deal or public coupon): its link shows. */
  offers: boolean;
  builder: boolean;
  /** Theme & layout switches (issues 1426, 1427): the wishlist heart and the compare icon. */
  wishlist: boolean;
  compare: boolean;
  menuDialogId: string;
  /** The EN | বাং switch (client component). */
  localeSwitch: ReactNode;
  /** Desktop header style from Theme & Layout (issue 363); v2 unless the shop published v1. */
  variant?: HeaderVariant | undefined;
}

/**
 * GET form to the search page: works without JS (Meilisearch results page, issue 162). With
 * `categories` it starts with the "All" category select of the master header (45:16768).
 */
export function SearchForm({
  locale,
  t,
  compact,
  categories,
  idPrefix = "search",
  label,
}: {
  locale: Locale;
  t: HeaderT;
  compact?: boolean;
  categories?: CategoryNode[];
  /** A second search on the page (home hero B) needs its own field ids and landmark name. */
  idPrefix?: string;
  label?: string;
}) {
  const id = `${idPrefix}-${compact ? "mobile" : "desktop"}`;
  return (
    <form
      role="search"
      aria-label={label}
      action={href(routes.search, locale)}
      method="get"
      className={cx(
        "flex flex-1 items-center overflow-hidden rounded-lg",
        // The desktop bar never shrinks below its select, field minimum and button.
        categories?.length ? "min-w-min" : "min-w-0",
        // Keyboard focus in the field: a 2 px border on the whole bar (M05 27:15325).
        "has-[input:focus-visible]:outline-2 has-[input:focus-visible]:-outline-offset-2 has-[input:focus-visible]:outline-brand-primary",
        // Phone: grey field on the white bar; tablet: white field on the dark bar (255:32813).
        compact ? "bg-surface-page md:bg-surface-card" : "bg-surface-card",
        // The phone search overlay (issue 981, M05): the field at the top of the screen, beside
        // the back arrow, above the overlay's panel.
        compact &&
          "data-overlay:fixed data-overlay:top-[calc(env(safe-area-inset-top)+--spacing(1))] data-overlay:right-[max(--spacing(4),env(safe-area-inset-right))] data-overlay:left-[calc(env(safe-area-inset-left)+--spacing(11.5))] data-overlay:z-60 data-overlay:bg-surface-card",
      )}
    >
      {categories?.length ? (
        <span className="relative flex shrink-0 items-center self-stretch border-e border-line-default">
          {/* A fixed width, so a long category never grows it into the field (owner, 19 Dec). */}
          <SearchCategory
            label={t("searchCategory")}
            className={cx(
              "h-full w-20 truncate appearance-none bg-transparent py-3 ps-3.5 pe-8.5 text-body font-medium text-fg-secondary xl:w-28",
              "focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus-ring",
            )}
          >
            <option value="">{t("searchAll")}</option>
            {categories.map((c) => (
              <option key={c.id} value={c.handle}>
                {c.name}
              </option>
            ))}
          </SearchCategory>
          <IconChevronDown
            size={14}
            className="pointer-events-none absolute end-3.5 text-fg-secondary"
          />
        </span>
      ) : null}
      <label htmlFor={id} className="sr-only">
        {t("search")}
      </label>
      {/* Beside the category select (desktop) the field keeps at least 240 px from xl, and
          146 px on the narrowest desktops (owner, 19 Dec: it shrank to "Se"). */}
      <span
        className={cx(
          "flex flex-1 items-center gap-2 px-3.5",
          categories?.length ? "min-w-50 xl:min-w-74" : "min-w-0",
        )}
      >
        <IconSearch size={18} className="shrink-0 text-fg-muted" />
        <SearchSuggest
          id={id}
          locale={locale}
          searchPath={href(routes.search, locale)}
          placeholder={t("searchPlaceholder")}
          compact={!!compact}
          labels={{
            panel: t("suggestPanel"),
            recent: t("suggestRecent"),
            removeRecent: t("suggestRemove", { q: "{q}" }),
            categories: t("suggestCategories"),
            brands: t("suggestBrands"),
            popular: t("suggestPopular"),
            products: t("suggestProducts"),
            seeAll: t("suggestSeeAll", { n: "{n}", q: "{q}" }),
            empty: t("suggestEmpty"),
            callForPrice: t("suggestCallForPrice"),
            perMetre: t("suggestPerMetre"),
            close: t("suggestClose"),
            clear: t("suggestClear"),
          }}
        />
      </span>
      <button
        type="submit"
        // Phones submit from the keyboard: the button is for screen readers only there, with no
        // size of its own (issue 761: its padding used to leave a clipped 40 px box).
        className={
          compact
            ? "sr-only"
            : cx(
                "min-h-11 bg-brand-primary px-5 text-body font-semibold text-brand-on-primary hover:brightness-95",
                focus,
              )
        }
      >
        {t("searchButton")}
      </button>
    </form>
  );
}

/**
 * Desktop category bar with a mega menu per top category (F-07b 252:44870, issue 878). Disclosure
 * pattern: a button with aria-expanded opens a named group of links, and the category page itself
 * is the "Show all" link in the panel's footer. MegaMenuEscape adds hover, click, Esc and the
 * scrim; without JS, CSS hover and focus-within show the server-rendered panel.
 */
function CategoryBar({
  locale,
  t,
  categories,
  megaMenus,
}: {
  locale: Locale;
  t: HeaderT;
  categories: CategoryNode[];
  megaMenus?: Record<string, MegaMenuData> | undefined;
}) {
  // The ring sits inside the item: the sticky bar above and the panel below would clip one outside.
  const item = cx(
    "flex items-center gap-0.75 rounded-sm px-1.5 py-3.25 text-body font-medium whitespace-nowrap text-fg-primary max-xl:text-body-sm",
    "hover:text-brand-primary-text focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus-ring",
  );
  const caption = "text-caption font-semibold uppercase [:lang(bn)_&]:normal-case";
  return (
    <nav
      id={NAV_ID}
      aria-label={t("mainNav")}
      className="border-b border-line-default bg-surface-card"
    >
      <ul
        className={cx(
          "relative mx-auto flex max-w-page flex-wrap items-center gap-x-0.5 px-gutter pb-0.75",
          // The 3 px line under every item in Figma, drawn once across the content width.
          "after:absolute after:inset-x-gutter after:bottom-0 after:h-0.75 after:bg-brand-primary",
        )}
      >
        {categories.map((c) => {
          if (!c.children.length) {
            return (
              <li key={c.id} data-menu>
                <a href={href(c.path, locale)} className={item}>
                  {c.name}
                </a>
              </li>
            );
          }
          const menu: MegaMenuData = megaMenus?.[c.id] ?? {
            columns: [
              {
                id: `${c.id}-cats`,
                heading: t("megaCategories"),
                links: c.children.map((s) => ({ label: s.name, href: href(s.path, locale) })),
              },
            ],
            promo: null,
            summary: t("megaSummarySubs", { count: formatNumber(c.children.length) }),
            totalProducts: 0,
            brandCount: 0,
          };
          const triggerId = `${NAV_ID}-trigger-${c.handle}`;
          const panelId = `${NAV_ID}-panel-${c.handle}`;
          return (
            <li key={c.id} data-menu data-has-panel="" className="group">
              <button
                type="button"
                id={triggerId}
                data-mega-trigger
                aria-expanded="false"
                aria-controls={panelId}
                className={cx(
                  item,
                  "cursor-pointer group-data-open:text-brand-primary-text",
                  "in-[nav:not([data-enhanced])]:group-focus-within:text-brand-primary-text in-[nav:not([data-enhanced])]:group-hover:text-brand-primary-text",
                )}
              >
                {c.name}
                <IconChevronDown
                  size={12}
                  className="text-fg-muted transition-transform group-data-open:rotate-180 group-data-open:text-brand-primary-text max-xl:hidden"
                />
              </button>
              <div
                id={panelId}
                role="group"
                aria-labelledby={triggerId}
                data-mega-panel
                className={cx(
                  "invisible absolute inset-x-gutter top-full z-30 overflow-hidden rounded-b-tile bg-surface-card opacity-0 shadow-overlay transition-opacity",
                  "group-data-open:visible group-data-open:opacity-100",
                  // Pure-CSS fallback when JS is disabled (before MegaMenuEscape sets data-enhanced).
                  "in-[nav:not([data-enhanced])]:group-focus-within:visible in-[nav:not([data-enhanced])]:group-focus-within:opacity-100 in-[nav:not([data-enhanced])]:group-hover:visible in-[nav:not([data-enhanced])]:group-hover:opacity-100",
                )}
              >
                <div className="flex items-start gap-6 px-6 py-7 xl:gap-10 xl:px-8">
                  {menu.columns.map((col) => (
                    <div
                      key={col.id}
                      data-mega-column
                      className="flex min-w-0 flex-1 flex-col gap-2.5"
                    >
                      <p className={cx(caption, "text-fg-muted")}>{col.heading}</p>
                      <ul className="flex flex-col gap-2.5">
                        {col.links.map((link) => (
                          <li key={link.href} className="flex">
                            <a
                              href={link.href}
                              className={cx(
                                "flex min-w-0 items-center gap-1.5 rounded-xs text-body font-medium text-fg-primary hover:text-brand-primary-text",
                                focus,
                              )}
                            >
                              <span className="min-w-0">{link.label}</span>
                              {/* The bare number is for the eye; the link's name reads "IP Camera 30 products" (the hidden
                                  words are their own box, so the name has a space before them). */}
                              {link.count === undefined ? null : (
                                <>
                                  <span className="sr-only">
                                    {t("megaLinkCount", {
                                      count: link.count,
                                      n: formatNumber(link.count),
                                    })}
                                  </span>
                                  <span
                                    data-mega-count
                                    aria-hidden="true"
                                    className="shrink-0 text-caption font-normal text-fg-muted tabular-nums"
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
                  {menu.promo ? (
                    <div
                      data-mega-promo
                      className="relative flex min-h-mega-promo-h w-mega-promo-w shrink-0 flex-col items-start gap-2.5 rounded-xl bg-surface-page p-4.5 has-[a:focus-visible]:outline-2 has-[a:focus-visible]:outline-offset-2 has-[a:focus-visible]:outline-focus-ring"
                    >
                      <span className="text-fg-primary">
                        <CategoryIcon name={menu.promo.icon} size={36} />
                      </span>
                      {menu.promo.eyebrow ? (
                        <p className={cx(caption, "text-brand-accent-text")}>
                          {menu.promo.eyebrow}
                        </p>
                      ) : null}
                      <p className="text-body font-semibold text-fg-primary">{menu.promo.title}</p>
                      {menu.promo.subtitle ? (
                        <p className="text-caption text-fg-secondary">{menu.promo.subtitle}</p>
                      ) : null}
                      <a
                        href={menu.promo.cta.href}
                        className="inline-flex items-center gap-1.5 text-caption font-semibold text-brand-primary-text outline-none after:absolute after:inset-0 after:rounded-xl"
                      >
                        {menu.promo.cta.label}
                        <IconChevronRight size={14} />
                      </a>
                    </div>
                  ) : null}
                </div>
                <div
                  data-mega-footer
                  className="flex items-center justify-between gap-4 bg-surface-page px-6 py-3.5 xl:px-8"
                >
                  <p className="text-caption text-fg-secondary">{menu.summary}</p>
                  <a
                    href={href(c.path, locale)}
                    className={cx(
                      "inline-flex shrink-0 items-center gap-1.5 rounded-xs text-body font-semibold text-brand-primary-text hover:underline",
                      focus,
                    )}
                  >
                    {t("showAll", { category: c.name })}
                    <IconChevronRight size={14} />
                  </a>
                </div>
              </div>
            </li>
          );
        })}
      </ul>
      <MegaMenuEscape navId={NAV_ID} scrimId={SCRIM_ID} />
    </nav>
  );
}

/**
 * Header / Desktop v2 (45:16722 in T-01 198:5) from lg up: utility strip, dark main bar (sticky:
 * the compact row on scroll, no JS and no CLS) and category bar. Below lg: Header / Mobile
 * (27:14551) with the menu button and the search row. The cart count and subtotal (CartLink,
 * issue 724), the wishlist count (WishlistLink, issue 196) and the compare count (CompareLink,
 * issue 193) are read in the browser.
 */
export function Header(p: HeaderProps) {
  const { locale, t } = p;
  const phone = p.hotline ? (
    <a
      href={`tel:${p.hotline.replace(/[^\d+]/g, "")}`}
      aria-label={t("call", { phone: p.hotline })}
      className={cx("inline-flex items-center gap-1.5 font-semibold text-fg-primary", focus)}
    >
      <IconPhone size={13} className="text-brand-primary-text" />
      {p.hotline}
    </a>
  ) : null;

  // Utility links (45:16723). Offers & Deals only while something runs there (issue 243); Store
  // Locator is the showroom page, shown when an address is published. EMI and Corporate join
  // this list with their pages.
  const pageLinks = (
    [
      ["track-order", routes.trackOrder, t("trackOrder"), IconTruck],
      ["help", routes.help, t("help"), IconHeadset],
    ] as const
  ).filter(([slug]) => hasContentPage(slug, locale));
  const utility = [
    ...(p.offers ? [["offers", routes.offers, t("offersDeals"), IconGift] as const] : []),
    ...(p.stores ? [["stores", routes.stores, t("storeLocator"), IconMapPin] as const] : []),
    ...pageLinks,
  ];

  return (
    <>
      {p.variant === "v1" ? (
        <DesktopHeaderV1 {...p} utility={utility} />
      ) : (
        /* Desktop: one banner landmark for the three rows. `contents` gives it no box of its own,
          so the main bar still sticks to the page, not to this wrapper. */
        <header className="hidden lg:contents">
          <div
            id={SCRIM_ID}
            data-mega-scrim
            aria-hidden="true"
            className="pointer-events-none invisible fixed inset-0 z-20 bg-overlay opacity-0 transition-opacity data-open:pointer-events-auto data-open:visible data-open:opacity-100 max-lg:hidden"
          />
          <div className="relative z-30 bg-surface-page max-lg:hidden">
            <div className="mx-auto flex max-w-page items-center gap-5 px-gutter py-1.75 text-caption">
              <p className="flex min-w-0 flex-1 items-center gap-4 text-fg-secondary">
                {p.tagline ? <span className="truncate">{p.tagline}</span> : null}
                {phone}
              </p>
              {utility.map(([slug, path, label, Icon]) => (
                <a
                  key={slug}
                  href={href(path, locale)}
                  className={cx(
                    "inline-flex items-center gap-1.25 font-semibold whitespace-nowrap text-fg-secondary hover:text-brand-primary-text",
                    focus,
                  )}
                >
                  <Icon size={13} />
                  {label}
                </a>
              ))}
              {p.localeSwitch}
            </div>
          </div>
          <div className="sticky top-0 z-40 bg-brand-primary-dark max-lg:hidden">
            {/* Below xl the gaps tighten and the account keeps its icon, so the search keeps its
                minimum width (owner, 19 Dec). */}
            <div
              data-header-row
              className="mx-auto flex max-w-page items-center gap-4 px-gutter py-4 xl:gap-7"
            >
              {/* Logo slot (45:16762): 48 tall and as wide as the logo (owner, 19 Dec: not a
                  fixed 200, so the search gets the space). The img has its own width and
                  height, so nothing shifts. */}
              <a
                href={href(routes.home, locale)}
                className={cx("flex h-12 shrink-0 items-center rounded-sm", focus)}
              >
                <Logo logo={p.logo} name={p.name} surface="dark" />
              </a>
              <SearchForm locale={locale} t={t} categories={p.categories} />
              {/* Header actions (45:16779). */}
              <div className="flex shrink-0 items-center gap-4 xl:gap-5.5">
                {p.compare ? (
                  <CompareLink
                    prefix={href(routes.compare, locale)}
                    className={cx("flex items-center rounded-sm text-fg-inverse", focus)}
                    badgeClassName="top-px start-4.5 border-brand-primary-dark"
                    icon={
                      <span className="flex h-8.5 w-9 pt-1.5">
                        <IconCompare size={26} />
                      </span>
                    }
                  />
                ) : null}
                {accountsLive && p.wishlist ? (
                  <WishlistLink
                    href={href(routes.accountWishlist, locale)}
                    className={cx("flex items-center rounded-sm text-fg-inverse", focus)}
                    badgeClassName="top-px start-4.5 border-brand-primary-dark"
                    // The cart's 36x34 box: the 26 px icon low and left, the count over its top right.
                    icon={
                      <span className="flex h-8.5 w-9 pt-1.5">
                        <IconHeart size={26} />
                      </span>
                    }
                  />
                ) : null}
                {accountsLive ? (
                  <a
                    href={href(routes.account, locale)}
                    className={cx("flex items-center gap-2.5 rounded-sm text-fg-inverse", focus)}
                  >
                    <IconUser size={26} />
                    <span className="flex flex-col max-xl:sr-only">
                      <span className="text-body font-semibold">{t("account")}</span>
                      <span className="text-caption text-fg-muted">
                        <SignedIn yes={t("myAccount")} no={t("signIn")} />
                      </span>
                    </span>
                  </a>
                ) : null}
                <CartLink
                  href={href(routes.cart, locale)}
                  label={t("cart")}
                  className={cx("flex items-center gap-2.5 rounded-sm text-fg-inverse", focus)}
                  badgeClassName="top-px start-4.5 border-brand-primary-dark"
                  // 36x34 box: the 26 px icon sits low and left, the count over its top right.
                  icon={
                    <span className="flex h-8.5 w-9 pt-1.5">
                      <IconCart size={26} />
                    </span>
                  }
                  showTotal
                >
                  <span className="text-body font-semibold">{t("cart")}</span>
                </CartLink>
              </div>
              {p.builder ? (
                // Icon only (named, with a tooltip) until the page is wide enough for its label
                // beside a full search (2xl); Figma's 1440 frame has no room for both.
                <a
                  href={href(routes.builder, locale)}
                  title={t("builder")}
                  className={cx(
                    "flex shrink-0 items-center gap-2 rounded-lg border border-fg-inverse/35 bg-fg-inverse/8 px-3.5 py-3 text-body font-semibold text-fg-inverse 2xl:px-4.5",
                    focus,
                  )}
                >
                  <IconCpu size={18} />
                  <span className="max-2xl:sr-only">{t("builder")}</span>
                </a>
              ) : null}
            </div>
          </div>
          <div className="relative z-30 max-lg:hidden">
            <CategoryBar locale={locale} t={t} categories={p.categories} megaMenus={p.megaMenus} />
          </div>
        </header>
      )}

      {/* Phones (Header / Mobile 198:10558): white, a 36 px row (icons keep 44 px tap areas) and
          the search below. Tablets (TT-01 255:32787, 255:32824): a dark bar with the search
          inline, then a white row of the top categories; no bottom bar. */}
      <header className="lg:hidden">
        <div className="flex flex-wrap items-center gap-x-3 bg-surface-card px-4 pt-3 pb-2.5 md:flex-nowrap md:gap-3.5 md:bg-surface-dark md:px-6 md:py-4">
          <MenuButton
            dialogId={p.menuDialogId}
            label={t("menu")}
            className={cx(
              "tap-target inline-flex size-6 items-center justify-center rounded-md text-fg-primary md:text-fg-inverse",
              focus,
            )}
          >
            <IconMenu />
          </MenuButton>
          {/* Logo slot 150x36 (I198:10558;27:14555, 255:32790). */}
          <a
            href={href(routes.home, locale)}
            className={cx(
              "tap-target flex h-9 max-w-37.5 min-w-0 shrink-0 items-center rounded-sm",
              focus,
            )}
          >
            <Logo logo={p.logo} name={p.name} height={30} className="md:hidden" />
            <Logo
              logo={p.logo}
              name={p.name}
              surface="dark"
              height={30}
              className="max-md:hidden"
            />
          </a>
          <span className="flex-1 md:hidden" />
          <div className="order-last mt-2.5 flex min-h-11 basis-full md:order-none md:mt-0 md:min-w-0 md:flex-1 md:basis-auto">
            <SearchForm locale={locale} t={t} compact />
          </div>
          {/* Tablets (TT-01 255:32790): the wishlist heart before the cart, as on desktop. */}
          {accountsLive && p.wishlist ? (
            <WishlistLink
              href={href(routes.accountWishlist, locale)}
              className={cx(
                "tap-target inline-flex h-8 w-8.5 items-center justify-center rounded-md text-fg-inverse max-md:hidden",
                focus,
              )}
              badgeClassName="top-0.5 end-0.5 border-surface-dark"
              icon={<IconHeart />}
            />
          ) : null}
          <CartLink
            href={href(routes.cart, locale)}
            label={t("cart")}
            className={cx(
              "tap-target inline-flex h-8 w-8.5 items-center justify-center rounded-md text-fg-primary md:text-fg-inverse",
              focus,
            )}
            badgeClassName="top-0.5 end-0.5 border-surface-card md:border-surface-dark"
            icon={<IconCart />}
          />
        </div>
        <nav
          aria-label={t("mainNav")}
          className="border-b border-line-default bg-surface-card max-md:hidden"
        >
          <ul className="flex gap-5 overflow-x-auto px-6">
            {p.categories.map((c) => (
              <li key={c.id} className="shrink-0">
                <a
                  href={href(c.path, locale)}
                  className={cx(
                    "flex min-h-11 items-center rounded-sm text-body font-semibold whitespace-nowrap text-fg-primary hover:text-brand-primary-text",
                    focus,
                  )}
                >
                  {c.name}
                </a>
              </li>
            ))}
            {p.builder ? (
              <li className="shrink-0">
                <a
                  href={href(routes.builder, locale)}
                  className={cx(
                    "flex min-h-11 items-center rounded-sm text-body font-semibold whitespace-nowrap text-brand-primary-text",
                    focus,
                  )}
                >
                  {t("builder")}
                </a>
              </li>
            ) : null}
          </ul>
        </nav>
      </header>
    </>
  );
}

type UtilityLink = readonly [string, string, string, typeof IconTruck];

/**
 * Header V1 on desktop (Figma 12:3164, issue 363): a dark utility strip, a white main bar (logo
 * for light backgrounds, the bordered search, round action buttons) and the brand-colour
 * category bar with the "Browse categories" vertical mega menu (HeaderV1.tsx). Same links,
 * counts and search as v2; phones and tablets keep the shared header below.
 */
async function DesktopHeaderV1(p: HeaderProps & { utility: readonly UtilityLink[] }) {
  const { locale, t } = p;
  // Imported only on this branch, so the Browse menu's browser code is sent only with V1.
  const { BrowseCategoriesBar } = await import("./HeaderV1.tsx");
  const action = cx(
    "flex items-center gap-2.5 rounded-sm text-fg-primary hover:text-brand-primary-text",
    focus,
  );
  // The 40 px soft circle behind each icon (12:3164).
  const circle = (icon: ReactNode) => (
    <span className="flex size-10 items-center justify-center rounded-full bg-surface-page">
      {icon}
    </span>
  );
  const onDark =
    "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fg-inverse";
  return (
    <header className="hidden lg:contents" data-header="v1">
      <div
        id={SCRIM_ID}
        data-mega-scrim
        aria-hidden="true"
        className="pointer-events-none invisible fixed inset-0 z-20 bg-overlay opacity-0 transition-opacity data-open:pointer-events-auto data-open:visible data-open:opacity-100 max-lg:hidden"
      />
      <div className="relative z-30 bg-surface-dark text-fg-inverse max-lg:hidden">
        <div className="mx-auto flex max-w-page items-center gap-5 px-gutter py-1.75 text-caption">
          <p className="flex min-w-0 flex-1 items-center gap-4 text-fg-inverse-muted">
            {p.tagline ? <span className="truncate">{p.tagline}</span> : null}
            {p.hotline ? (
              <a
                href={`tel:${p.hotline.replace(/[^\d+]/g, "")}`}
                aria-label={t("call", { phone: p.hotline })}
                className={cx(
                  "inline-flex items-center gap-1.5 font-semibold text-fg-inverse",
                  onDark,
                )}
              >
                <IconPhone size={13} />
                {p.hotline}
              </a>
            ) : null}
          </p>
          {/* Offers sits on the category bar in V1 (12:3164), not in the strip. */}
          {p.utility
            .filter(([slug]) => slug !== "offers")
            .map(([slug, path, label, Icon]) => (
              <a
                key={slug}
                href={href(path, locale)}
                className={cx(
                  "inline-flex items-center gap-1.25 font-semibold whitespace-nowrap text-fg-inverse hover:underline",
                  onDark,
                )}
              >
                <Icon size={13} />
                {label}
              </a>
            ))}
          {p.localeSwitch}
        </div>
      </div>
      <div className="sticky top-0 z-40 border-b border-line-default bg-surface-card max-lg:hidden">
        <div
          data-header-row
          className="mx-auto flex max-w-page items-center gap-4 px-gutter py-4 xl:gap-7"
        >
          <a
            href={href(routes.home, locale)}
            className={cx("flex h-12 shrink-0 items-center rounded-sm", focus)}
          >
            <Logo logo={p.logo} name={p.name} />
          </a>
          <div className="flex flex-1 rounded-lg border-2 border-brand-primary">
            <SearchForm locale={locale} t={t} categories={p.categories} />
          </div>
          <div className="flex shrink-0 items-center gap-4">
            {p.compare ? (
              <CompareLink
                prefix={href(routes.compare, locale)}
                className={action}
                badgeClassName="top-0 end-0 border-surface-card"
                icon={circle(<IconCompare size={20} />)}
              />
            ) : null}
            {accountsLive && p.wishlist ? (
              <WishlistLink
                href={href(routes.accountWishlist, locale)}
                className={action}
                badgeClassName="top-0 end-0 border-surface-card"
                icon={circle(<IconHeart size={20} />)}
              />
            ) : null}
            {accountsLive ? (
              <a href={href(routes.account, locale)} className={action}>
                {circle(<IconUser size={20} />)}
                <span className="flex flex-col max-xl:sr-only">
                  <span className="text-body font-semibold">{t("account")}</span>
                  <span className="text-caption text-fg-secondary">
                    <SignedIn yes={t("myAccount")} no={t("signIn")} />
                  </span>
                </span>
              </a>
            ) : null}
            <CartLink
              href={href(routes.cart, locale)}
              label={t("cart")}
              className={action}
              badgeClassName="top-0 end-0 border-surface-card"
              icon={circle(<IconCart size={20} />)}
              showTotal
            >
              <span className="text-body font-semibold">{t("cart")}</span>
            </CartLink>
          </div>
        </div>
      </div>
      <BrowseCategoriesBar
        locale={locale}
        t={t}
        categories={p.categories}
        megaMenus={p.megaMenus}
        offers={p.offers}
        builder={p.builder}
        scrimId={SCRIM_ID}
      />
    </header>
  );
}
