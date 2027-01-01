import { cx, formatNumber, Skeleton } from "@technova/ui";
import { IconChevronRight } from "@technova/ui/icons";
import type { ReactNode } from "react";
import type { HomeItem, Link, Tone } from "../../lib/home.ts";
import { HOME } from "../../lib/messages.ts";
import { cardClass, pillClass } from "../ui/classes.ts";

/** The parts Home is drawn from (B01 148:786). Server-friendly: no state. */

export const DOT: Record<Tone, string> = {
  danger: "bg-status-danger",
  warning: "bg-status-warning",
  info: "bg-status-info",
  success: "bg-status-success",
  muted: "bg-line-strong",
};

export const TEXT: Record<Tone, string> = {
  danger: "text-status-danger-text",
  warning: "text-status-warning-text",
  info: "text-status-info-text",
  success: "text-status-success-text",
  muted: "text-fg-muted",
};

const focus =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";

/** A link; an old-admin screen opens in a new tab and says so to screen readers. */
export function HomeLink({
  link,
  className,
  children,
  label,
}: {
  link: Link;
  className?: string;
  children: ReactNode;
  /** The accessible name, when the visible text is not enough. */
  label?: string;
}) {
  return (
    <a
      href={link.href}
      className={className}
      aria-label={label ? `${label}${link.external ? ` ${HOME.opensOld}` : ""}` : undefined}
      {...(link.external ? { target: "_blank", rel: "noreferrer" } : {})}
    >
      {children}
      {link.external && !label ? <span className="sr-only"> {HOME.opensOld}</span> : null}
    </a>
  );
}

/** B01's top tiles (148:857): label, a big number, a dot and a hint. The whole tile is a link. */
export function StatLink({ item }: { item: HomeItem }) {
  const tile = cx(
    "group flex min-w-0 flex-col gap-2 rounded-3xl bg-surface-card p-4 shadow-float md:p-5",
    item.link && "transition-shadow hover:shadow-dropdown hover:ring-1 hover:ring-line-default",
    item.link && focus,
  );
  const body = (
    <>
      <span className="text-caption font-medium text-fg-muted">{item.label}</span>
      <span className="text-h2 font-extrabold text-fg-primary tabular-nums md:text-title">
        {item.value ?? formatNumber(item.count)}
      </span>
      {item.hint ? (
        <span className="flex items-baseline gap-1.5 text-caption font-semibold text-fg-secondary">
          <span aria-hidden className={cx("size-2 shrink-0 rounded-full", DOT[item.tone])} />
          <span className="min-w-0">{item.hint}</span>
        </span>
      ) : null}
    </>
  );
  // No old admin to open (no valid shop host): the number still shows, without a link.
  if (!item.link) return <div className={tile}>{body}</div>;
  return (
    <HomeLink link={item.link} className={tile}>
      {body}
    </HomeLink>
  );
}

/** A row of B01's "Today's queue" (148:886): a coloured bar, two lines, an Open pill. */
export function QueueRow({ item }: { item: HomeItem }) {
  return (
    <li className="flex items-center gap-3 rounded-xl bg-surface-tile p-3.5">
      <span aria-hidden className={cx("h-9 w-1 shrink-0 rounded-xs", DOT[item.tone])} />
      <div className="flex min-w-0 flex-1 flex-col gap-0.75">
        <p className="text-body font-semibold text-fg-primary">{item.label}</p>
        {item.hint ? <p className="text-caption text-fg-muted">{item.hint}</p> : null}
      </div>
      {item.link ? (
        <HomeLink
          link={item.link}
          label={`${HOME.attention.open}: ${item.label}`}
          className={pillClass("secondary")}
        >
          {HOME.attention.open}
        </HomeLink>
      ) : null}
    </li>
  );
}

/** A row of "Catalogue health" or "Store health" (148:943): a label left, the value right. */
export function CountRow({
  label,
  value,
  tone,
  link,
}: {
  label: string;
  value: ReactNode;
  tone: Tone;
  link?: Link | null;
}) {
  const body = (
    <>
      <span className="min-w-0 flex-1 text-body-sm font-medium text-fg-secondary">{label}</span>
      <span className={cx("text-body font-bold tabular-nums", TEXT[tone])}>{value}</span>
      {link ? (
        <IconChevronRight
          size={16}
          aria-hidden
          className="text-fg-muted transition-transform group-hover:translate-x-0.5"
        />
      ) : null}
    </>
  );
  if (!link) return <li className="flex min-h-8 items-center gap-2">{body}</li>;
  return (
    <li>
      <HomeLink
        link={link}
        className={cx(
          "group -mx-2 flex min-h-10 items-center gap-2 rounded-lg px-2 hover:bg-surface-tile",
          focus,
        )}
      >
        {body}
      </HomeLink>
    </li>
  );
}

/** A card of Home: title, an optional link on the right, the content. */
export function HomeCard({
  title,
  meta,
  action,
  children,
  className,
}: {
  title: string;
  meta?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section aria-label={title} className={cx(cardClass, className)}>
      <div className="flex min-h-6 items-center gap-2">
        <h2 className="min-w-0 flex-1 text-body-lg font-bold text-fg-primary">
          {title}
          {meta ? (
            <span className="ml-2 text-caption font-medium text-fg-muted">{meta}</span>
          ) : null}
        </h2>
        {action}
      </div>
      {children}
    </section>
  );
}

/** The card's "Open all" link, top right (148:885). */
export function CardLink({ link, children }: { link: Link; children: ReactNode }) {
  return (
    <HomeLink
      link={link}
      className={cx(
        "shrink-0 rounded-md text-body-sm font-semibold text-brand-primary-text hover:underline",
        focus,
      )}
    >
      {children}
    </HomeLink>
  );
}

/** A read that failed: said in the card, never a made-up zero. */
export function Unavailable() {
  return <p className="text-body-sm text-fg-muted">{HOME.unavailable}</p>;
}

/** Placeholders while a card's numbers load. */
export function TilesSkeleton({ count }: { count: number }) {
  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4 lg:gap-4">
      {Array.from({ length: count }, (_, i) => (
        <div
          key={i}
          className="flex flex-col gap-3 rounded-3xl bg-surface-card p-4 shadow-float md:p-5"
        >
          <Skeleton className="h-3 w-20" />
          <Skeleton className="h-7 w-14" />
          <Skeleton className="h-3 w-28" />
        </div>
      ))}
    </div>
  );
}

export function CardSkeleton({ title, rows }: { title: string; rows: number }) {
  return (
    <HomeCard title={title}>
      <div aria-busy="true" className="flex flex-col gap-3">
        {Array.from({ length: rows }, (_, i) => (
          <Skeleton key={i} className="h-10 w-full rounded-xl" />
        ))}
      </div>
    </HomeCard>
  );
}
