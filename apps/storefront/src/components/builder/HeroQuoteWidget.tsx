"use client";

import type { Place } from "@technova/clients/builder";
import { cx, formatNumber, formatPrice } from "@technova/ui";
import { IconMinus, IconPlus } from "@technova/ui/icons";
import { useEffect, useRef, useState } from "react";
import { quickQuotePackage } from "../../lib/actions/builder.ts";
import { encodeState, MAX_CAMERAS } from "../../lib/builder/state.ts";

const focus =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";
const PLACES = ["home", "shop", "office", "factory"] as const satisfies readonly Place[];
const DEBOUNCE_MS = 250;

export interface HeroQuoteLabels {
  eyebrow: string;
  title: string;
  where: string;
  places: Record<(typeof PLACES)[number], string>;
  how: string;
  decrease: string;
  increase: string;
  /** "{place} kit · {n} camera" (one) and "{place} kit · {n} cameras" (many). */
  kitOne: string;
  kitMany: string;
  from: string;
  unavailable: string;
  cta: string;
}

/**
 * The compact Quick quote for the home page's Hero C (Figma 246:14516 · P-00): where the cameras
 * go, how many, and the API's price for that kit, with a link into the builder holding the same
 * answers. Priced in the browser after the page loads, so the cached home page never shows a stale
 * price. Never invents a number: no answer, no price. Labels come from the server (no message
 * provider is needed on the home page).
 */
export function HeroQuoteWidget({
  builderHref,
  labels,
  initialTotal,
}: {
  /** The full builder's path in this locale. */
  builderHref: string;
  labels: HeroQuoteLabels;
  /**
   * The parts total of the starting kit (home, four cameras), read on the server from the shared
   * 60 s cache, so a visit asks the builder nothing. null: it could not be read; the first tap
   * asks again.
   */
  initialTotal: number | null;
}) {
  const [place, setPlace] = useState<(typeof PLACES)[number]>("home");
  const [count, setCount] = useState(4);
  // The kit's total: the seeded one, then the API's answer after each change. undefined = asking.
  const [price, setPrice] = useState<number | null | undefined>(initialTotal);
  const seeded = useRef(true);
  const indoor = Math.ceil(count / 2);
  const outdoor = count - indoor;

  useEffect(() => {
    // The starting kit is already priced: ask only once the shopper changes something.
    if (seeded.current) {
      seeded.current = false;
      return;
    }
    setPrice(undefined);
    let live = true;
    const timer = window.setTimeout(async () => {
      const got = await quickQuotePackage({ place, indoor, outdoor }).catch(() => ({
        error: "unavailable" as const,
      }));
      if (!live) return;
      setPrice(
        "result" in got && got.result.status !== "incomplete" ? got.result.totals.total : null,
      );
    }, DEBOUNCE_MS);
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [place, indoor, outdoor]);

  const href = `${builderHref}?p=${encodeState({
    answers: { place, cameras: { indoor, outdoor } },
    picks: {},
    step: 7,
  })}`;
  const stepBtn = cx(
    "inline-flex size-11 items-center justify-center rounded-md text-brand-primary-text disabled:opacity-40 md:size-10 lg:size-9",
    focus,
  );

  return (
    <section
      aria-labelledby="hero-quote-title"
      data-testid="hero-quote"
      className="flex min-w-0 flex-col gap-3 rounded-2xl border border-line-default bg-surface-card p-5 md:rounded-auth lg:flex-20 lg:gap-2.5 lg:p-4"
    >
      <p className="text-caption font-semibold tracking-wide text-brand-primary-text uppercase">
        {labels.eyebrow}
      </p>
      <h2 id="hero-quote-title" className="text-h3 text-fg-primary md:text-h2 lg:text-h3">
        {labels.title}
      </h2>
      <fieldset className="flex min-w-0 flex-col gap-2">
        <legend className="mb-1 text-body font-medium text-fg-secondary">{labels.where}</legend>
        <div className="grid grid-cols-2 gap-2">
          {PLACES.map((p) => (
            <button
              key={p}
              type="button"
              aria-pressed={place === p}
              onClick={() => setPlace(p)}
              className={cx(
                "inline-flex min-h-11 items-center justify-center rounded-lg border px-3 text-body font-semibold lg:min-h-10",
                place === p
                  ? "border-brand-primary bg-brand-primary text-brand-on-primary"
                  : "border-line-default bg-surface-card text-fg-primary hover:border-brand-primary",
                focus,
              )}
            >
              {labels.places[p]}
            </button>
          ))}
        </div>
      </fieldset>
      <div className="flex flex-col gap-2">
        <p className="text-body font-medium text-fg-secondary" id="hero-quote-count">
          {labels.how}
        </p>
        <div
          role="group"
          aria-labelledby="hero-quote-count"
          className="inline-flex w-fit items-center rounded-lg border border-line-strong"
        >
          <button
            type="button"
            aria-label={labels.decrease}
            disabled={count <= 1}
            onClick={() => setCount((n) => Math.max(1, n - 1))}
            className={stepBtn}
          >
            <IconMinus size={16} />
          </button>
          <output
            data-testid="hero-quote-count"
            className="min-w-12 text-center text-body font-semibold tabular-nums"
          >
            {formatNumber(count)}
          </output>
          <button
            type="button"
            aria-label={labels.increase}
            disabled={count >= MAX_CAMERAS}
            onClick={() => setCount((n) => Math.min(MAX_CAMERAS, n + 1))}
            className={stepBtn}
          >
            <IconPlus size={16} />
          </button>
        </div>
      </div>
      <div className="flex min-h-16 flex-col justify-center rounded-lg bg-surface-page p-3 lg:min-h-0">
        {typeof price === "number" ? (
          <>
            <p className="text-caption text-fg-secondary">
              {(count === 1 ? labels.kitOne : labels.kitMany)
                .replace("{place}", labels.places[place])
                .replace("{n}", formatNumber(count))}
            </p>
            <p className="text-h2 text-fg-primary tabular-nums" data-testid="hero-quote-price">
              <span className="text-body font-medium text-fg-secondary">{labels.from} </span>
              {formatPrice(price)}
            </p>
          </>
        ) : price === null ? (
          <p role="status" className="text-body text-fg-secondary">
            {labels.unavailable}
          </p>
        ) : (
          <p aria-hidden className="text-body text-fg-muted">
            …
          </p>
        )}
      </div>
      <a
        href={href}
        className={cx(
          "inline-flex min-h-11 items-center justify-center gap-2 rounded-button bg-brand-primary px-6 py-3 text-body font-semibold text-brand-on-primary hover:brightness-95",
          focus,
        )}
      >
        {labels.cta}
        <span aria-hidden>→</span>
      </a>
    </section>
  );
}
