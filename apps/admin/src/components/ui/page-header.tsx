import { IconChevronLeft } from "@technova/ui/icons";
import type { ReactNode } from "react";

/**
 * A page's head (B06 149:2604, B01 148:848): 28 px title, a muted meta line, actions on the right
 * (pills, see pillClass), and an optional back link above the title.
 */
export function PageHeader({
  title,
  meta,
  actions,
  back,
}: {
  title: ReactNode;
  meta?: ReactNode;
  actions?: ReactNode;
  back?: { href: string; label: string };
}) {
  return (
    <header className="flex flex-wrap items-center gap-x-2.5 gap-y-3">
      <div className="flex min-w-0 flex-1 basis-64 flex-col gap-1">
        {back ? (
          <a
            href={back.href}
            className="inline-flex w-fit items-center gap-1 rounded-md text-body-sm font-semibold text-brand-primary-text hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
          >
            <IconChevronLeft size={16} />
            {back.label}
          </a>
        ) : null}
        <h1 className="text-h2 break-words text-fg-primary md:text-title">{title}</h1>
        {meta ? <p className="text-body text-fg-muted">{meta}</p> : null}
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2.5">{actions}</div> : null}
    </header>
  );
}
