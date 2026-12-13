import { pageHref, paginationRange } from "@technova/ui";

const link =
  "sr-only rounded-xs text-body font-semibold text-brand-primary-text underline focus:not-sr-only focus:px-2 focus:py-1 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";

/**
 * Plain links to every page of a listing (`?page=N`, each self-canonical), for crawlers and for
 * keyboard and screen-reader users. Load more is the visible control, so each link is visually
 * hidden and shows itself only when it takes focus. Server component.
 */
export function PageLinks({
  page,
  totalPages,
  basePath,
  query,
  label,
  previousLabel,
  nextLabel,
  pageLabel,
}: {
  page: number;
  totalPages: number;
  basePath: string;
  query: string;
  label: string;
  previousLabel: string;
  nextLabel: string;
  pageLabel: string;
}) {
  if (totalPages <= 1) return null;
  return (
    <nav aria-label={label} className="flex flex-wrap items-center gap-1.5 self-start">
      {page > 1 ? (
        <a href={pageHref(basePath, page - 1, query)} rel="prev" className={link}>
          {previousLabel}
        </a>
      ) : null}
      {paginationRange(page, totalPages).map((p) =>
        p === null ? null : (
          <a
            key={p}
            href={pageHref(basePath, p, query)}
            aria-current={p === page ? "page" : undefined}
            aria-label={`${pageLabel} ${p}`}
            className={link}
          >
            {p}
          </a>
        ),
      )}
      {page < totalPages ? (
        <a href={pageHref(basePath, page + 1, query)} rel="next" className={link}>
          {nextLabel}
        </a>
      ) : null}
    </nav>
  );
}
