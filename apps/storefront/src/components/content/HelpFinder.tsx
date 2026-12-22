"use client";

import type { ReactNode } from "react";
import { useState } from "react";
import { IconSearch } from "@technova/ui/icons";
import { faqMatches } from "../../lib/help-topics.ts";
import { FaqList } from "./FaqList.tsx";

// Search and the FAQ list share one value (#851). Typing filters the entries already on the
// page. The form still submits with GET when JavaScript is off, so a `?q=` link keeps working.

export interface HelpFinderItem {
  question: string;
  answerHtml: string;
}

export function HelpFinder({
  action,
  title,
  initialQuery,
  items,
  searchLabel,
  placeholder,
  faqTitle,
  faqHref,
  noMatches,
  topics,
  contact,
}: {
  action: string;
  title: string;
  initialQuery: string;
  items: HelpFinderItem[];
  searchLabel: string;
  placeholder: string;
  faqTitle: string;
  faqHref?: string | undefined;
  noMatches: string;
  topics: ReactNode;
  contact: ReactNode;
}) {
  const [query, setQuery] = useState(initialQuery);
  const shown = items.filter((item) => faqMatches(item.question, item.answerHtml, query));
  return (
    <>
      <section
        data-testid="help-hero"
        className="flex flex-col md:h-help-hero md:items-center md:justify-center md:gap-5 md:rounded-2xl md:bg-surface-dark md:px-8"
      >
        <h1 className="text-center text-display text-fg-primary max-md:sr-only md:text-fg-inverse">
          {title}
        </h1>
        <form
          role="search"
          aria-label={searchLabel}
          method="get"
          action={action}
          onSubmit={(event) => event.preventDefault()}
          className="w-full md:max-w-help"
        >
          <label htmlFor="help-search" className="sr-only">
            {searchLabel}
          </label>
          <div
            data-testid="help-search"
            className="flex h-help-search items-center gap-2 rounded-xl border border-line-default bg-surface-card px-4 md:border-0"
          >
            <IconSearch size={20} className="text-fg-muted" />
            <input
              id="help-search"
              type="search"
              name="q"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={placeholder}
              className="h-full min-w-0 flex-1 rounded-xs bg-transparent text-body text-fg-primary placeholder:text-fg-muted focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus-ring"
            />
          </div>
        </form>
      </section>

      {topics}

      <section className="flex flex-col gap-4">
        <h2 className="text-h2 text-fg-primary">
          {faqHref ? (
            <a
              href={faqHref}
              className="tap-target rounded-xs focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
            >
              {faqTitle}
            </a>
          ) : (
            faqTitle
          )}
        </h2>
        {shown.length ? (
          <FaqList flat groups={[{ title: "", items: shown }]} />
        ) : (
          <p className="text-body text-fg-secondary">{noMatches}</p>
        )}
      </section>

      {contact}
    </>
  );
}
