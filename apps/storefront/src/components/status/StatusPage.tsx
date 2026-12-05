import { buttonClasses, cx } from "@technova/ui";
import { IconSearch } from "@technova/ui/icons";
import type { ReactNode } from "react";

export interface StatusLink {
  href: string;
  label: string;
  /** Hidden below the md breakpoint (the mobile 404 frame has four pills, the desktop frame five). */
  desktopOnly?: boolean;
}

/**
 * Centred status layout from the 404 frames (252:60049 desktop, M37 138:2055).
 * A 500 has no frame, so it uses the same composition with its own code and actions.
 */
export function StatusPage({
  code,
  title,
  titleMobile,
  body,
  bodyMobile,
  searchAction,
  searchLabel,
  searchPlaceholder,
  actionsOnMobile = false,
  primary,
  secondary,
  links,
}: {
  code: string;
  title: string;
  /** Replaces `title` below md. */
  titleMobile?: string;
  body: string;
  bodyMobile?: string;
  searchAction: string;
  searchLabel: string;
  searchPlaceholder: string;
  /** The mobile 404 frame has no buttons. A 500 still needs Try again on a phone. */
  actionsOnMobile?: boolean;
  primary: ReactNode;
  secondary?: ReactNode;
  links: readonly StatusLink[];
}) {
  return (
    <main
      id="main"
      className="mx-auto flex w-full max-w-page flex-col items-center px-gutter pb-16 pt-10 md:pb-24 md:pt-24"
    >
      <p
        aria-hidden="true"
        className="text-center text-display-md text-brand-primary-text md:text-display-lg"
      >
        {code}
      </p>
      <h1 className="mt-6 text-center text-h2 text-fg-primary md:text-h1">
        {titleMobile ? (
          <>
            <span className="md:hidden">{titleMobile}</span>
            <span className="hidden md:inline">{title}</span>
          </>
        ) : (
          title
        )}
      </h1>
      <p className="mt-3 max-w-search text-center text-body-lg text-fg-secondary">
        {bodyMobile ? (
          <>
            <span className="md:hidden">{bodyMobile}</span>
            <span className="hidden md:inline">{body}</span>
          </>
        ) : (
          body
        )}
      </p>
      <form role="search" action={searchAction} method="get" className="mt-6 w-full max-w-search">
        <label htmlFor="status-search" className="sr-only">
          {searchLabel}
        </label>
        <div className="flex h-field items-center gap-2 rounded-xl border border-line-strong bg-surface-card px-4 focus-within:border-brand-primary focus-within:shadow-focus">
          <IconSearch size={18} className="shrink-0 text-fg-muted" aria-hidden="true" />
          <input
            id="status-search"
            name="q"
            type="search"
            required
            placeholder={searchPlaceholder}
            className="h-full min-w-0 flex-1 self-stretch bg-transparent text-body-lg text-fg-primary outline-none placeholder:text-fg-muted"
          />
        </div>
      </form>
      <div
        className={cx(
          "mt-5 flex-wrap items-center justify-center gap-3",
          actionsOnMobile ? "flex" : "hidden md:flex",
        )}
      >
        {primary}
        {secondary}
      </div>
      <ul className="mt-6 flex flex-wrap justify-center gap-2">
        {links.map((link) => (
          <li key={link.href} className={link.desktopOnly ? "hidden md:list-item" : undefined}>
            <a
              href={link.href}
              className="inline-flex min-h-11 items-center rounded-full border border-line-default bg-surface-card px-4 text-body text-fg-secondary hover:border-line-strong hover:text-fg-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring md:min-h-9"
            >
              {link.label}
            </a>
          </li>
        ))}
      </ul>
    </main>
  );
}

export function statusPrimaryLink(href: string, label: string) {
  return (
    <a href={href} className={buttonClasses({ size: "lg" })}>
      {label}
    </a>
  );
}

export function statusSecondaryLink(href: string, label: string) {
  return (
    <a href={href} className={buttonClasses({ variant: "secondary", size: "lg" })}>
      {label}
    </a>
  );
}
