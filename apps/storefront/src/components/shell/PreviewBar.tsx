import { PREVIEW_EXIT_PATH } from "../../lib/theme-preview-core.ts";

/**
 * The bar an admin sees while previewing an unpublished theme (issue 358) or a CMS draft (issue
 * 580, with its own exit link). Rendered only in draft mode, so no cached page and no customer
 * ever has it. A plain link: works without JavaScript.
 */
export function PreviewBar({
  text,
  exitLabel,
  exitHref = PREVIEW_EXIT_PATH,
}: {
  text: string;
  exitLabel: string;
  exitHref?: string;
}) {
  return (
    <div
      role="status"
      className="sticky top-0 z-50 flex flex-wrap items-center justify-center gap-x-4 gap-y-1 bg-status-warning-soft px-gutter py-2 text-center text-sm text-fg-primary"
    >
      <span>{text}</span>
      {/* A plain <a>, not next/link: a full page load, so the exit route can clear the cookies. */}
      <a href={exitHref} className="font-semibold underline underline-offset-2">
        {exitLabel}
      </a>
    </div>
  );
}
