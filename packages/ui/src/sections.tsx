import type { ReactNode } from "react";
import { cx } from "./cx.ts";
import { IconChevronRight } from "./icons/generated.tsx";

export interface SectionTitleProps {
  title: ReactNode;
  subtitle?: ReactNode;
  /** "View all" link on the right. */
  link?: { href: string; label: ReactNode };
  headingLevel?: 2 | 3;
  id?: string;
  className?: string;
}

/** Section heading with optional subtitle and "View all" link (Figma 3:323). */
export function SectionTitle({
  title,
  subtitle,
  link,
  headingLevel = 2,
  id,
  className,
}: SectionTitleProps) {
  const H = `h${headingLevel}` as "h2" | "h3";
  return (
    <div className={cx("flex items-end justify-between gap-4", className)}>
      <div className="flex flex-col gap-1">
        <H id={id} className="text-h2 text-fg-primary">
          {title}
        </H>
        {subtitle ? <p className="text-body text-fg-secondary">{subtitle}</p> : null}
      </div>
      {link ? (
        <a
          href={link.href}
          className="tap-target inline-flex shrink-0 items-center gap-1.5 rounded-xs text-body font-semibold text-brand-primary-text hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
        >
          {link.label}
          <IconChevronRight size={16} />
        </a>
      ) : null}
    </div>
  );
}

export interface CategoryTileProps {
  href: string;
  name: ReactNode;
  /** e.g. "124 products" / "১২৪টি পণ্য". */
  count?: ReactNode;
  /** Icon from @technova/ui/icons or a category image. */
  icon: ReactNode;
  className?: string;
}

/** Category tile (Figma 3:317): icon in a soft circle, name, product count. One link. */
export function CategoryTile({ href, name, count, icon, className }: CategoryTileProps) {
  return (
    <a
      href={href}
      className={cx(
        "flex flex-col items-center gap-2.5 rounded-card border border-line-default bg-surface-card px-3 py-4.5 text-center",
        "hover:border-brand-primary hover:shadow-card focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring",
        className,
      )}
    >
      <span className="flex size-14 items-center justify-center rounded-full bg-brand-primary-soft text-brand-primary-text">
        {icon}
      </span>
      <span className="text-body font-semibold text-fg-primary">{name}</span>
      {count ? <span className="text-caption text-fg-muted">{count}</span> : null}
    </a>
  );
}
