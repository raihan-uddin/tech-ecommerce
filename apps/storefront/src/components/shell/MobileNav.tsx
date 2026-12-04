import { cx } from "@technova/ui";
import {
  IconCart,
  IconChevronDown,
  IconChevronRight,
  IconCpu,
  IconGrid,
  IconHome,
  IconPhone,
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
import { SignedIn } from "./SignedIn.tsx";

const focus =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";
const row = "flex min-h-12 w-full items-center gap-3 px-4 text-body font-medium text-fg-primary";

/**
 * M02 · Menu Drawer (27:14919): a native modal <dialog> opened by MenuButton. The browser keeps
 * focus inside, closes on Esc and returns focus; the close button is a form method="dialog" (no
 * JS); categories are <details> accordions (2 levels). Page scroll is locked in globals.css.
 */
export function MobileMenu({
  id,
  locale,
  t,
  categories,
  hotline,
  localeSwitch,
  languageLabel,
}: {
  id: string;
  locale: Locale;
  t: HeaderT;
  categories: CategoryNode[];
  hotline?: string | undefined;
  localeSwitch: ReactNode;
  languageLabel: string;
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
      <form method="dialog" className="flex justify-end px-2 pt-2">
        <button
          type="submit"
          aria-label={t("closeMenu")}
          className={cx("inline-flex size-11 items-center justify-center rounded-md", focus)}
        >
          <IconX size={20} />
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
      <nav aria-label={t("mainNav")}>
        <ul>
          {categories.map((c) => (
            <li key={c.id}>
              {c.children.length ? (
                <details className="group">
                  <summary
                    className={cx(
                      row,
                      "cursor-pointer list-none group-open:text-brand-primary-text",
                      focus,
                    )}
                  >
                    <CategoryIcon name={c.icon} size={18} />
                    <span className="flex-1">{c.name}</span>
                    <IconChevronDown size={16} className="text-fg-muted group-open:rotate-180" />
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
      <div className="flex items-center gap-2.5 px-4 py-3.5">
        <span className="text-body font-medium">{languageLabel}</span>
        {localeSwitch}
      </div>
      {hotline ? (
        <a
          href={`tel:${hotline.replace(/[^\d+]/g, "")}`}
          className={cx(row, "mt-auto mb-4", focus)}
        >
          <IconPhone size={18} className="text-brand-primary-text" />
          {hotline}
        </a>
      ) : null}
    </dialog>
  );
}

/** Bottom Nav / Mobile (27:14575): fixed below lg; Package Builder only with its flag. */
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
    "flex min-h-11 min-w-16 flex-col items-center justify-center gap-1 rounded-md text-caption text-fg-secondary",
    focus,
  );
  return (
    <nav
      aria-label={t("menu")}
      className="fixed inset-x-0 bottom-0 z-40 border-t border-line-default bg-surface-card lg:hidden"
    >
      <ul className="flex h-16 items-center justify-around px-2">
        <li>
          <a href={href(routes.home, locale)} className={item}>
            <IconHome size={20} />
            {homeLabel}
          </a>
        </li>
        <li>
          <MenuButton dialogId={menuDialogId} className={item}>
            <IconGrid size={20} />
            {t("categories")}
          </MenuButton>
        </li>
        {builder ? (
          <li>
            <a href={href(routes.builder, locale)} className={item}>
              <IconCpu size={20} />
              {t("builder")}
            </a>
          </li>
        ) : null}
        <li>
          <CartLink
            href={href(routes.cart, locale)}
            label={t("cart")}
            className={item}
            badgeClassName="top-0.5 start-1/2 ms-1"
            icon={<IconCart size={20} />}
          >
            {t("cart")}
          </CartLink>
        </li>
        {accountsLive ? (
          <li>
            <a href={href(routes.account, locale)} className={item}>
              <IconUser size={20} />
              {t("account")}
            </a>
          </li>
        ) : null}
      </ul>
    </nav>
  );
}
