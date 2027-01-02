import { cx, Logo, type LogoSet } from "@technova/ui";
import {
  IconCart,
  IconChevronDown,
  IconChevronRight,
  IconCpu,
  IconGift,
  IconGrid,
  IconHome,
  IconUser,
  IconX,
} from "@technova/ui/icons";
import type { Locale } from "next-intl";
import type { ReactNode } from "react";
import { href, type CategoryNode } from "../../lib/catalog/categories.ts";
import { accountsLive, routes } from "../../lib/routes.ts";
import { CategoryIcon } from "../CategoryIcon.tsx";
import type { HeaderT } from "./Header.tsx";
import { CartLink } from "./CartLink.tsx";
import { MenuButton } from "./MenuButton.tsx";
import { NavLink } from "./NavLink.tsx";
import { SignedIn } from "./SignedIn.tsx";

const focus =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";
// M02 rows: 46 high (13 + 20 + 13), icon 18, label 14 medium.
const row = "flex min-h-11.5 w-full items-center gap-3 px-4 text-body font-medium text-fg-primary";

/**
 * M02 · Menu Drawer (27:14919): the logo with the close button, "Login / Register", the
 * categories (an open group in blue with its sub-list on grey), then the language switch.
 * A native modal <dialog> opened by MenuButton. The browser keeps
 * focus inside, closes on Esc and returns focus; the close button is a form method="dialog" (no
 * JS); categories are <details> accordions (2 levels). Page scroll is locked in globals.css.
 */
export function MobileMenu({
  id,
  locale,
  t,
  categories,
  localeSwitch,
  languageLabel,
  logo,
  name,
  offers,
}: {
  id: string;
  locale: Locale;
  t: HeaderT;
  categories: CategoryNode[];
  localeSwitch: ReactNode;
  languageLabel: string;
  logo: LogoSet;
  /** Business name (logo alt text). */
  name: string;
  /** Something runs on /offers: an "Offers & Deals" row under the account row (issue 243). */
  offers: boolean;
}) {
  const accountRow = cx(row, "bg-brand-primary-soft font-semibold text-brand-primary-text", focus);
  return (
    <dialog
      id={id}
      aria-label={t("menu")}
      // Backdrop click closes where supported; Esc and the close button work everywhere.
      {...{ closedby: "any" }}
      className="m-0 h-dvh max-h-none w-80 max-w-full flex-col overflow-y-auto bg-surface-card text-fg-primary backdrop:bg-overlay open:flex lg:hidden"
    >
      <form
        method="dialog"
        className="flex items-center justify-between px-4 pt-3 pb-3.5 large-text:flex-nowrap!"
      >
        {/* Logo slot (27:14928): 150x36. */}
        <a
          href={href(routes.home, locale)}
          className={cx("tap-target flex h-9 max-w-37.5 items-center rounded-sm", focus)}
        >
          <Logo logo={logo} name={name} height={30} />
        </a>
        <button
          type="submit"
          aria-label={t("closeMenu")}
          className={cx(
            "tap-target -me-1 inline-flex size-8 items-center justify-center rounded-md",
            focus,
          )}
        >
          <IconX size={22} />
        </button>
      </form>
      {accountsLive ? (
        <SignedIn
          yes={
            <a href={href(routes.account, locale)} className={accountRow}>
              <IconUser size={20} />
              {t("myAccount")}
            </a>
          }
          no={
            <a href={href(routes.login, locale)} className={accountRow}>
              <IconUser size={20} />
              {t("login")}
            </a>
          }
        />
      ) : null}
      {offers ? (
        <a href={href(routes.offers, locale)} className={cx(row, focus)}>
          <IconGift size={18} />
          <span className="flex-1">{t("offersDeals")}</span>
          <IconChevronRight size={16} className="text-fg-muted" />
        </a>
      ) : null}
      <nav aria-label={t("mainNav")}>
        <ul>
          {categories.map((c) => (
            <li key={c.id}>
              {c.children.length ? (
                <details className="group">
                  <summary
                    className={cx(
                      row,
                      "cursor-pointer list-none group-open:font-semibold group-open:text-brand-primary-text",
                      focus,
                    )}
                  >
                    <CategoryIcon name={c.icon} size={18} />
                    <span className="flex-1">{c.name}</span>
                    {/* Closed: chevron right, like the other rows; open: chevron down. */}
                    <IconChevronRight size={16} className="text-fg-muted group-open:hidden" />
                    <IconChevronDown size={16} className="hidden text-fg-muted group-open:block" />
                  </summary>
                  <ul className="bg-surface-page ps-11.5">
                    {c.children.map((s) => (
                      <li key={s.id}>
                        <a
                          href={href(s.path, locale)}
                          className={cx(
                            "flex min-h-11 items-center text-body text-fg-secondary",
                            focus,
                          )}
                        >
                          {s.name}
                        </a>
                      </li>
                    ))}
                    <li>
                      <a
                        href={href(c.path, locale)}
                        className={cx(
                          "flex min-h-11 items-center text-body font-semibold text-brand-primary-text",
                          focus,
                        )}
                      >
                        {t("showAll", { category: c.name })}
                      </a>
                    </li>
                  </ul>
                </details>
              ) : (
                <a href={href(c.path, locale)} className={cx(row, focus)}>
                  <CategoryIcon name={c.icon} size={18} />
                  <span className="flex-1">{c.name}</span>
                  <IconChevronRight size={16} className="text-fg-muted" />
                </a>
              )}
            </li>
          ))}
        </ul>
      </nav>
      {/* No row while the shop has nothing to switch (Bangla site off, issue 1435). */}
      {localeSwitch && (
        <div className="flex items-center gap-2.5 px-4 py-3.5">
          <span className="text-body font-medium">{languageLabel}</span>
          {localeSwitch}
        </div>
      )}
    </dialog>
  );
}

/**
 * Bottom Nav / Mobile (27:14575, TM-01 198:10691): fixed on phones (none on tablet, TT-01). 22 px icons over 12/16 labels;
 * the page shown is blue and semibold (aria-current, set after hydration), the rest muted. The
 * Package Builder sits raised in the middle, only with its flag.
 */
export function BottomNav({
  locale,
  t,
  homeLabel,
  menuDialogId,
  builder,
}: {
  locale: Locale;
  t: HeaderT;
  homeLabel: string;
  menuDialogId: string;
  builder: boolean;
}) {
  const item = cx(
    "flex min-h-11 min-w-16 flex-col items-center justify-center gap-1 rounded-md text-caption text-fg-muted",
    // Five names beside each other have no room to grow: they keep their size (issue 2514).
    "large-text:text-capped-sm large-text:leading-3!",
    "aria-[current=page]:font-semibold aria-[current=page]:text-brand-primary-text",
    focus,
  );
  return (
    <nav
      aria-label={t("menu")}
      data-bottom-nav=""
      // Phones only: tablets (TT-01) have the category row instead. Not on the product page
      // (TM-03 198:11080) or a cart with items (M07 30:15012): their sticky bar takes the bottom edge.
      className="fixed inset-x-0 bottom-0 z-40 border-t border-line-default bg-surface-card md:hidden [body:has([data-cart-sticky])_&]:hidden [body:has([data-sticky-cta])_&]:hidden"
    >
      <ul className="flex h-16 items-center justify-between px-4.5 large-text:flex-nowrap!">
        <li>
          <NavLink href={href(routes.home, locale)} path={routes.home} className={item}>
            <IconHome size={22} />
            {homeLabel}
          </NavLink>
        </li>
        <li>
          <MenuButton dialogId={menuDialogId} className={item}>
            <IconGrid size={22} />
            {t("categories")}
          </MenuButton>
        </li>
        {builder ? (
          <li>
            <NavLink
              href={href(routes.builder, locale)}
              path={routes.builder}
              className={cx(item, "font-semibold text-fg-secondary")}
            >
              <span className="flex size-10.5 large-text:size-8 items-center justify-center rounded-full bg-brand-accent text-brand-on-accent">
                <IconCpu size={22} />
              </span>
              {t("builder")}
            </NavLink>
          </li>
        ) : null}
        <li>
          <CartLink
            href={href(routes.cart, locale)}
            label={t("cart")}
            className={item}
            badgeClassName="top-0.5 start-1/2 ms-1"
            icon={<IconCart size={22} />}
            currentPath={routes.cart}
          >
            {t("cart")}
          </CartLink>
        </li>
        {accountsLive ? (
          <li>
            <NavLink href={href(routes.account, locale)} path={routes.account} className={item}>
              <IconUser size={22} />
              {t("account")}
            </NavLink>
          </li>
        ) : null}
      </ul>
    </nav>
  );
}
