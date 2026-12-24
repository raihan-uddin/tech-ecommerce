import type { ReactNode } from "react";
import { cx } from "./cx.ts";
import { IconChevronLeft, IconChevronRight, IconHome } from "./icons/generated.tsx";

const focusRing =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";

export interface BreadcrumbItem {
  label: ReactNode;
  /** Omit on the current (last) item. */
  href?: string;
}

export interface BreadcrumbProps {
  items: readonly BreadcrumbItem[];
  /** Accessible name of the nav landmark ("Breadcrumb" / "ব্রেডক্রাম্ব"). */
  label: string;
  /**
   * How the first crumb (the home page) shows. "label" (default): home icon, chevron, then the
   * label (listing pages, 198:1878). "icon": the icon alone is the link and the label is read
   * to screen readers only (product page, 198:3336).
   */
  home?: "label" | "icon";
  /**
   * Below this breakpoint the trail is one line of the parent pages, each cut with an ellipsis
   * when the line is full; the current page is left out (its name is the heading under the
   * trail). From the breakpoint up, the whole trail as usual. For pages whose phone frame has no
   * room for a wrapping trail but whose BreadcrumbList must stay visible (issue 1640).
   */
  compact?: "md" | "lg";
  className?: string;
}

/** Static class names per breakpoint (Tailwind reads them from the source). */
const COMPACT = {
  md: {
    list: "max-md:flex-nowrap",
    item: "max-md:min-w-0 max-md:last:hidden",
    link: "max-md:min-w-0",
    text: "max-md:block max-md:truncate",
  },
  lg: {
    list: "max-lg:flex-nowrap",
    item: "max-lg:min-w-0 max-lg:last:hidden",
    link: "max-lg:min-w-0",
    text: "max-lg:block max-lg:truncate",
  },
} as const;

/**
 * Breadcrumb (Figma 3:291): nav > ol, chevron separators, last item is the
 * current page. The app renders BreadcrumbList JSON-LD from the same items.
 */
export function Breadcrumb({ items, label, home = "label", compact, className }: BreadcrumbProps) {
  const c = compact ? COMPACT[compact] : undefined;
  // The ellipsis is on a span inside the link: clipping the link itself would cut its tap area.
  const text = (label: ReactNode) => (c ? <span className={c.text}>{label}</span> : label);
  return (
    <nav aria-label={label} className={className}>
      <ol className={cx("flex flex-wrap items-center gap-1.5 text-caption", c?.list)}>
        {items.map((item, i) => {
          const last = i === items.length - 1;
          if (i === 0 && home === "icon" && item.href) {
            return (
              <li key={i} className="inline-flex items-center">
                <a
                  href={item.href}
                  className={cx(
                    "tap-target rounded-xs text-fg-secondary hover:text-brand-primary-text",
                    focusRing,
                  )}
                >
                  <IconHome size={14} />
                  <span className="sr-only">{item.label}</span>
                </a>
              </li>
            );
          }
          return (
            <li key={i} className={cx("inline-flex items-center gap-1.5", c?.item)}>
              {/* Figma 198:1878: a 14 px home icon, then a 14 px separator before every crumb,
                  the first one (the home page) included. */}
              {i === 0 ? <IconHome size={14} className="shrink-0 text-fg-secondary" /> : null}
              <IconChevronRight size={14} className="shrink-0 text-fg-muted" />
              {last || !item.href ? (
                <span
                  aria-current={last ? "page" : undefined}
                  className={cx(
                    last ? "font-semibold text-fg-primary" : "text-fg-secondary",
                    c?.text,
                  )}
                >
                  {item.label}
                </span>
              ) : (
                <a
                  href={item.href}
                  className={cx(
                    "tap-target rounded-xs text-fg-secondary hover:text-brand-primary-text hover:underline",
                    focusRing,
                    c?.link,
                  )}
                >
                  {text(item.label)}
                </a>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

/** Page numbers to show: first, last, current ±1, with gaps as null. */
export function paginationRange(page: number, total: number): Array<number | null> {
  if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1);
  const pages = new Set([1, total, page - 1, page, page + 1].filter((p) => p >= 1 && p <= total));
  if (page <= 3) [2, 3, 4].forEach((p) => pages.add(p));
  if (page >= total - 2) [total - 3, total - 2, total - 1].forEach((p) => pages.add(p));
  const sorted = [...pages].sort((a, b) => a - b);
  const out: Array<number | null> = [];
  sorted.forEach((p, i) => {
    if (i > 0 && p - sorted[i - 1]! > 1) out.push(null);
    out.push(p);
  });
  return out;
}

/** Default URLs: "?page=n", and the bare path for page 1 (self-canonical, technical-seo-spec §3). */
export function pageHref(basePath: string, page: number, query?: string): string {
  // Same-origin absolute path only ("/c/nvr"), never "//host" or a full URL.
  if (!/^\/(?!\/)/.test(basePath))
    throw new Error(`pageHref: basePath must start with a single "/", got "${basePath}"`);
  const params = new URLSearchParams(query);
  if (page > 1) params.set("page", String(page));
  else params.delete("page");
  const qs = params.toString();
  return qs ? `${basePath}?${qs}` : basePath;
}

export interface PaginationProps {
  page: number;
  totalPages: number;
  /** Path of the listing, e.g. "/c/ip-camera"; links are crawlable <a href>. */
  basePath: string;
  /** Other query params to keep (filters, sort), e.g. "brand=dahua&sort=price". */
  query?: string;
  label: string;
  previousLabel: string;
  nextLabel: string;
  /** Screen-reader text before each number ("Page" / "পৃষ্ঠা"). */
  pageLabel: string;
  className?: string;
}

const cell =
  "inline-flex min-w-11 md:min-w-9.5 h-11 md:h-9.5 items-center justify-center rounded-md border px-2 text-body font-semibold tabular-nums";

/** Pagination (Figma 47:19538): real links, aria-current on the current page. Server component. */
export function Pagination({
  page,
  totalPages,
  basePath,
  query,
  label,
  previousLabel,
  nextLabel,
  pageLabel,
  className,
}: PaginationProps) {
  if (totalPages <= 1) return null;
  const linkCls = cx(
    cell,
    "border-line-default bg-surface-card text-fg-primary hover:border-brand-primary",
    focusRing,
  );
  const disabledCls = cx(cell, "border-line-default bg-surface-card text-fg-muted opacity-50");
  return (
    <nav aria-label={label} className={className}>
      <ul className="flex flex-wrap items-center gap-1.5">
        <li>
          {page > 1 ? (
            <a
              href={pageHref(basePath, page - 1, query)}
              rel="prev"
              aria-label={previousLabel}
              className={linkCls}
            >
              <IconChevronLeft size={16} />
            </a>
          ) : (
            <span aria-hidden className={disabledCls}>
              <IconChevronLeft size={16} />
            </span>
          )}
        </li>
        {paginationRange(page, totalPages).map((p, i) =>
          p === null ? (
            <li key={`gap-${i}`} aria-hidden className="px-1 text-fg-muted">
              …
            </li>
          ) : (
            <li key={p}>
              {p === page ? (
                <a
                  href={pageHref(basePath, p, query)}
                  aria-current="page"
                  aria-label={`${pageLabel} ${p}`}
                  className={cx(
                    cell,
                    "border-brand-primary bg-brand-primary text-brand-on-primary",
                    focusRing,
                  )}
                >
                  {p}
                </a>
              ) : (
                <a
                  href={pageHref(basePath, p, query)}
                  aria-label={`${pageLabel} ${p}`}
                  className={linkCls}
                >
                  {p}
                </a>
              )}
            </li>
          ),
        )}
        <li>
          {page < totalPages ? (
            <a
              href={pageHref(basePath, page + 1, query)}
              rel="next"
              aria-label={nextLabel}
              className={linkCls}
            >
              <IconChevronRight size={16} />
            </a>
          ) : (
            <span aria-hidden className={disabledCls}>
              <IconChevronRight size={16} />
            </span>
          )}
        </li>
      </ul>
    </nav>
  );
}
