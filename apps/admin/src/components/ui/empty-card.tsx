import type { ReactNode } from "react";
import { cardClass } from "./classes.ts";

/**
 * An empty state in a B · Modern card: icon tile, title, one sentence, one action, left-aligned
 * like the cards around it.
 */
export function EmptyCard({
  icon,
  title,
  description,
  action,
  headingLevel = 2,
}: {
  icon?: ReactNode;
  title: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
  headingLevel?: 2 | 3;
}) {
  const H = headingLevel === 3 ? "h3" : "h2";
  return (
    <div className={`${cardClass} items-start`}>
      {icon ? (
        <span
          aria-hidden
          className="inline-flex size-10 items-center justify-center rounded-xl bg-brand-primary-soft text-brand-primary-text"
        >
          {icon}
        </span>
      ) : null}
      <div className="flex flex-col gap-1">
        <H className="text-body-lg font-bold text-fg-primary">{title}</H>
        {description ? <p className="text-body text-fg-secondary">{description}</p> : null}
      </div>
      {action}
    </div>
  );
}
