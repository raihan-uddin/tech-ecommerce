"use client";

import { cx, formatDate } from "@technova/ui";
import { useState } from "react";
import {
  categoriesOf,
  isOn,
  type AppCard,
  type AppCategory,
  type AppState,
} from "../../lib/apps.ts";
import { APPS, SHELL } from "../../lib/messages.ts";
import { EmptyState, ErrorState } from "../screen-state.tsx";
import { PageHeader, cardClass } from "../ui/index.ts";

const PILL: Record<AppState, string> = {
  connected: "bg-status-success-soft text-status-success-text",
  untested: "bg-status-warning-soft text-status-warning-text",
  attention: "bg-status-danger-soft text-status-danger-text",
  off: "bg-surface-tile text-fg-secondary",
};

/**
 * B07 Apps & integrations (149:2674): a chip per group and a card per app with its state and
 * where it is set up. Read only: "Connect" is a link to the old admin's page, in a new tab.
 */
export function AppsScreen({
  cards,
  links,
  allowed,
  failed,
}: {
  cards: AppCard[];
  links: Record<AppCard["where"], string | null>;
  allowed: boolean;
  failed: boolean;
}) {
  const [group, setGroup] = useState<AppCategory | "all">("all");
  const groups = categoriesOf(cards);
  const shown = group === "all" ? cards : cards.filter((c) => c.category === group);

  return (
    <main className="flex flex-col gap-4">
      <PageHeader
        title={APPS.title}
        meta={allowed ? APPS.meta(cards.length, cards.filter(isOn).length) : undefined}
      />
      {!allowed ? (
        <EmptyState title={APPS.empty.title} description={APPS.empty.description} />
      ) : (
        <>
          <p className="text-body-sm text-fg-secondary">{APPS.note}</p>
          {failed ? <ErrorState state="unavailable" /> : null}
          {groups.length > 1 ? (
            <div role="group" aria-label={APPS.filter} className="flex flex-wrap gap-2">
              {(["all", ...groups] as const).map((g) => (
                <button
                  key={g}
                  type="button"
                  aria-pressed={group === g}
                  onClick={() => setGroup(g)}
                  className={cx(
                    "inline-flex min-h-9 shrink-0 items-center rounded-full border px-3 text-body-sm font-medium max-lg:min-h-11",
                    "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring",
                    group === g
                      ? "border-brand-primary bg-brand-primary text-brand-on-primary"
                      : "border-line-default bg-surface-card text-fg-secondary hover:text-fg-primary",
                  )}
                >
                  {g === "all" ? APPS.all : APPS.categories[g]}
                </button>
              ))}
            </div>
          ) : null}
          {shown.length ? (
            <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
              {shown.map((card) => (
                <li key={card.id}>
                  <AppTile card={card} href={links[card.where]} />
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-body-sm text-fg-secondary">{APPS.noneHere}</p>
          )}
        </>
      )}
    </main>
  );
}

function AppTile({ card, href }: { card: AppCard; href: string | null }) {
  return (
    <article aria-labelledby={`app-${card.id}`} className={cx(cardClass, "h-full")}>
      <div className="flex items-start gap-3">
        <span
          aria-hidden
          className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-brand-primary-soft text-body-lg font-bold text-brand-primary-text"
        >
          {card.name.slice(0, 1)}
        </span>
        <div className="flex min-w-0 flex-col">
          <h2 id={`app-${card.id}`} className="text-body font-bold text-fg-primary">
            {card.name}
          </h2>
          <p className="text-caption text-fg-muted">{APPS.categories[card.category]}</p>
        </div>
      </div>
      <p className="text-body-sm text-fg-secondary">{card.line}</p>
      <div className="mt-auto flex flex-wrap items-center gap-2">
        <span
          data-state={card.state}
          className={cx("rounded-full px-2.5 py-1 text-caption font-semibold", PILL[card.state])}
        >
          {APPS.states[card.state]}
        </span>
        {card.tested_at ? (
          <span className="text-caption text-fg-muted">
            {APPS.tested(formatDate(card.tested_at))}
          </span>
        ) : null}
      </div>
      {href ? (
        <a
          href={href}
          target="_blank"
          rel="noreferrer"
          title={APPS.where[card.where]}
          aria-label={APPS.open(card.name)}
          className="w-fit rounded-sm text-body-sm font-semibold text-brand-primary-text hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
        >
          {APPS.where[card.where]}
          <span className="sr-only">{SHELL.newTab}</span>
        </a>
      ) : (
        <p className="text-caption text-fg-muted">{APPS.where[card.where]}</p>
      )}
    </article>
  );
}
