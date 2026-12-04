"use client";

import type { ReactNode } from "react";
import { usePathname } from "../../i18n/navigation.ts";

/** Whether `path` (locale-free) is the page shown, or a page below it unless `exact`. */
export function isCurrent(pathname: string, path: string, exact = false): boolean {
  if (exact || path === "/") return pathname === path;
  return pathname === path || pathname.startsWith(`${path}/`);
}

/**
 * A bottom-bar link that marks the page shown with aria-current="page" (M-07: the active item is
 * blue and semibold, styled from the attribute). The server renders it unmarked; the mark comes
 * after hydration, so cached pages stay the same for every visitor.
 */
export function NavLink({
  href,
  path,
  className,
  children,
}: {
  href: string;
  /** The route without locale prefix, e.g. "/" or "/account". */
  path: string;
  className: string;
  children: ReactNode;
}) {
  const current = isCurrent(usePathname(), path);
  return (
    <a href={href} aria-current={current ? "page" : undefined} className={className}>
      {children}
    </a>
  );
}
