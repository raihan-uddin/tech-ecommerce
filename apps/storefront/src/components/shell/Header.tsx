import { cx, Logo, type LogoSet } from "@technova/ui";
import {
  IconCart,
  IconChevronDown,
  IconCpu,
  IconHeadset,
  IconMenu,
  IconPhone,
  IconSearch,
  IconTruck,
  IconUser,
} from "@technova/ui/icons";
import type { Locale } from "next-intl";
import type { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";
import { href, type CategoryNode } from "../../lib/catalog/categories.ts";
import { hasContentPage } from "../../lib/content.ts";
import { accountsLive, routes } from "../../lib/routes.ts";
import { MegaMenuEscape } from "./MegaMenuEscape.tsx";
import { CartLink } from "./CartLink.tsx";
import { MenuButton } from "./MenuButton.tsx";
import { SearchCategory } from "./SearchCategory.tsx";
import { SearchSuggest } from "./SearchSuggest.tsx";
import { SignedIn } from "./SignedIn.tsx";

export type HeaderT = Awaited<ReturnType<typeof getTranslations<"header">>>;

const focus =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";
const NAV_ID = "category-nav";

export interface HeaderProps {
  locale: Locale;
  t: HeaderT;
  name: string;
  logo: LogoSet;
  categories: CategoryNode[];
  /** From business settings (issue 367); hidden when not set. */
  hotline?: string | undefined;
  tagline?: string | undefined;
  builder: boolean;
  menuDialogId: string;
  /** The EN | বাং switch (client component). */
  localeSwitch: ReactNode;
}

/**
 * GET form to the search page: works without JS (Meilisearch results page, issue 162). With
 * `categories` it starts with the "All" category select of the master header (45:16768).
 */
function SearchForm({
  locale,
  t,
  compact,
  categories,
}: {
  locale: Locale;
  t: HeaderT;
  compact?: boolean;
  categories?: CategoryNode[];
}) {
  const id = compact ? "search-mobile" : "search-desktop";
  return (
    <form
      role="search"
      action={href(routes.search, locale)}
      method="get"
      className={cx(
        "flex min-w-0 flex-1 items-center overflow-hidden rounded-lg",
        // Keyboard focus in the field: a 2 px border on the whole bar (M05 27:15325).
        "has-[input:focus-visible]:outline-2 has-[input:focus-visible]:-outline-offset-2 has-[input:focus-visible]:outline-brand-primary",
        // Phone: grey field on the white bar; tablet: white field on the dark bar (255:32813).
        compact ? "bg-surface-page md:bg-surface-card" : "bg-surface-card",
      )}
    >
      {categories?.length ? (
        <span className="relative flex shrink-0 items-center self-stretch border-e border-line-default">
          <SearchCategory
            label={t("searchCategory")}
            className={cx(
              "field-sizing-content h-full appearance-none bg-transparent py-3 ps-3.5 pe-8.5 text-body font-medium text-fg-secondary",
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
      <span className="flex min-w-0 flex-1 items-center gap-2 px-3.5">
        <IconSearch size={18} className="text-fg-muted" />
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
            products: t("suggestProducts"),
            seeAll: t("suggestSeeAll", { n: "{n}", q: "{q}" }),
            empty: t("suggestEmpty"),
            callForPrice: t("suggestCallForPrice"),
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
 * Desktop category bar with a mega menu per top category (F-07b 252:44870). SSR links, CSS open.
 * As the master header (45:16830): items 2 px apart from the left edge (Figma's fourteen fill
 * the row; a shorter list is not spread out, issue 963) over a 3 px brand line, 50 px high.
 * Below 1280 the text is a step smaller and the arrows are hidden, so the launch category list is
 * one row from 1024 up. A longer list wraps to a second row rather than run off the page.
 */
function CategoryBar({
  locale,
  t,
  categories,
}: {
  locale: Locale;
  t: HeaderT;
  categories: CategoryNode[];
}) {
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
        {categories.map((c) => (
          <li key={c.id} data-menu className="group">
            <a
              href={href(c.path, locale)}
              className={cx(
                "flex items-center gap-0.75 px-1.5 py-3.25 text-body font-medium whitespace-nowrap text-fg-primary max-xl:text-body-sm",
                "group-focus-within:text-brand-primary-text group-hover:text-brand-primary-text",
                focus,
              )}
            >
              {c.name}
              {c.children.length ? (
                <IconChevronDown size={12} className="text-fg-muted max-xl:hidden" />
              ) : null}
            </a>
            {c.children.length ? (
              <div
                className={cx(
                  "invisible absolute inset-x-gutter top-full z-30 overflow-hidden rounded-b-card bg-surface-card opacity-0 shadow-dropdown transition-opacity",
                  "delay-150 group-focus-within:visible group-focus-within:opacity-100 group-focus-within:delay-0 group-hover:visible group-hover:opacity-100",
                  "group-data-dismissed:invisible! group-data-dismissed:opacity-0!",
                )}
              >
                <ul className="grid grid-cols-4 gap-x-6 gap-y-1 p-7">
                  {c.children.map((s) => (
                    <li key={s.id}>
                      <a
                        href={href(s.path, locale)}
                        className={cx(
                          "block rounded-xs py-1.5 text-body text-fg-primary hover:text-brand-primary-text",
                          focus,
                        )}
                      >
                        {s.name}
                      </a>
                    </li>
                  ))}
                </ul>
                <div className="flex justify-end bg-surface-page px-7 py-3">
                  <a
                    href={href(c.path, locale)}
                    className={cx(
                      "text-body font-semibold text-brand-primary-text hover:underline",
                      focus,
                    )}
                  >
                    {t("showAll", { category: c.name })}
                  </a>
                </div>
              </div>
            ) : null}
          </li>
        ))}
      </ul>
      <MegaMenuEscape navId={NAV_ID} />
    </nav>
  );
}

/**
 * Header / Desktop v2 (45:16722 in T-01 198:5) from lg up: utility strip, dark main bar (sticky:
 * the compact row on scroll, no JS and no CLS) and category bar. Below lg: Header / Mobile
 * (27:14551) with the menu button and the search row. Counts for compare/wishlist are post-launch;
 * the cart count and subtotal are read in the browser (CartLink, issue 724).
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

  // Utility links (45:16723). Offers & Deals, Store Locator, EMI and Corporate join this list
  // with their pages.
  const utility = (
    [
      ["track-order", routes.trackOrder, t("trackOrder"), IconTruck],
      ["help", routes.help, t("help"), IconHeadset],
    ] as const
  ).filter(([slug]) => hasContentPage(slug, locale));

  return (
    <>
      {/* Desktop: one banner landmark for the three rows. `contents` gives it no box of its own,
          so the main bar still sticks to the page, not to this wrapper. */}
      <header className="hidden lg:contents">
        <div className="bg-surface-page max-lg:hidden">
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
          <div className="mx-auto flex max-w-page items-center gap-7 px-gutter py-4">
            {/* Logo slot (45:16762): 200x48, the logo at its own size, left and centred. */}
            <a
              href={href(routes.home, locale)}
              className={cx("flex h-12 min-w-50 shrink-0 items-center rounded-sm", focus)}
            >
              <Logo logo={p.logo} name={p.name} surface="dark" />
            </a>
            <SearchForm locale={locale} t={t} categories={p.categories} />
            {/* Header actions (45:16779). Compare and wishlist join this group with their features. */}
            <div className="flex shrink-0 items-center gap-5.5">
              {accountsLive ? (
                <a
                  href={href(routes.account, locale)}
                  className={cx("flex items-center gap-2.5 rounded-sm text-fg-inverse", focus)}
                >
                  <IconUser size={26} />
                  <span className="flex flex-col">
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
              <a
                href={href(routes.builder, locale)}
                className={cx(
                  "flex shrink-0 items-center gap-2 rounded-lg border border-fg-inverse/35 bg-fg-inverse/8 px-4.5 py-3 text-body font-semibold text-fg-inverse",
                  focus,
                )}
              >
                <IconCpu size={18} />
                {t("builder")}
              </a>
            ) : null}
          </div>
        </div>
        <div className="max-lg:hidden">
          <CategoryBar locale={locale} t={t} categories={p.categories} />
        </div>
      </header>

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
          <div className="order-last mt-2.5 flex basis-full md:order-none md:mt-0 md:min-w-0 md:flex-1 md:basis-auto">
            <SearchForm locale={locale} t={t} compact />
          </div>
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
