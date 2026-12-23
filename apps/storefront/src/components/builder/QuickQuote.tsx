"use client";

import type { BuildResult, Place } from "@technova/clients/builder";
import { cx, formatNumber, formatPrice } from "@technova/ui";
import { IconCheck, IconInfo, IconMinus, IconPlus } from "@technova/ui/icons";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import { quickQuotePackage } from "../../lib/actions/builder.ts";
import {
  BUDGETS,
  budgetStatus,
  DEFAULT_SPOTS,
  encodeState,
  MAX_CAMERAS,
  PLACE_RANGE,
  PLACES,
  RECORDER_CHANNELS,
  SPOTS,
  spotCounts,
  type Budget,
  type Spot,
} from "../../lib/builder/state.ts";
import { trackBuilderStart, trackQuickQuoteComplete } from "../analytics/builder-events.ts";
import { AddPackage } from "./AddPackage.tsx";
import { LeadRequest } from "./LeadRequest.tsx";
import { PackageSummary } from "./PackageSummary.tsx";

const focus =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";
/** Wait after the last tap before asking the server (each tap changes the package). */
const DEBOUNCE_MS = 250;

/**
 * Quick quote (P-00 239:10232; phones in Bangla per the spec): Q1 the place, Q2 the spots to watch
 * (counted indoor and outdoor), Q3 an optional budget, and the instant quote beside them. The
 * default answers already give a package, so it takes no tap at all (spec §2.7: 3 or fewer).
 * Every amount is the API's. Needs the "builder" and "cart" messages.
 */
export function QuickQuote({
  initial,
  builderHref,
  contact,
}: {
  /** The quote for the default answers, priced on the server (null: the API was down). */
  initial: BuildResult | null;
  /** The full builder's path in this locale (the answers go in `?p=`). */
  builderHref: string;
  /** Where "Talk to an engineer" goes: the hotline (tel:) or the contact page. */
  contact: string;
}) {
  const t = useTranslations("builder");
  const [place, setPlace] = useState<Place>("home");
  const [spots, setSpots] = useState<readonly Spot[]>(DEFAULT_SPOTS);
  const [extra, setExtra] = useState({ indoor: 0, outdoor: 0 });
  const [budget, setBudget] = useState<Budget>(null);
  // Q3 wishes (P-00): the engine meets them from the products' own data, or says it could not.
  const [wish, setWish] = useState<{
    colour_at_night: boolean;
    audio: boolean;
    has_recorder: boolean;
    recorder_channels: number | null;
  }>({ colour_at_night: false, audio: false, has_recorder: false, recorder_channels: null });
  const [result, setResult] = useState<BuildResult | null>(initial);
  const [failed, setFailed] = useState(initial === null);
  const [busy, setBusy] = useState(false);
  const first = useRef(true);
  const completed = useRef(false);
  const counts = spotCounts(spots, extra);
  const tooMany = counts.total > MAX_CAMERAS;
  const request = {
    place,
    indoor: counts.indoor,
    outdoor: counts.outdoor,
    ...(wish.colour_at_night ? { colour_at_night: true } : {}),
    ...(wish.audio ? { audio: true } : {}),
    ...(wish.has_recorder
      ? {
          has_recorder: true,
          ...(wish.recorder_channels ? { recorder_channels: wish.recorder_channels } : {}),
        }
      : {}),
  };
  const requestKey = JSON.stringify(request);
  const seen = useRef(`${requestKey}|${budget}`);

  useEffect(() => {
    // The default answers were priced on the server.
    if (first.current) {
      first.current = false;
      return;
    }
    if (!counts.total || tooMany) return;
    setBusy(true);
    let live = true;
    const timer = window.setTimeout(async () => {
      const got = await quickQuotePackage(JSON.parse(requestKey)).catch(() => ({
        error: "unavailable" as const,
      }));
      if (!live) return;
      setBusy(false);
      if ("result" in got) {
        setResult(got.result);
        setFailed(false);
        // A complete quote after the shopper changed something: once per page view.
        if (got.result.status === "ok" && !completed.current) {
          completed.current = true;
          trackQuickQuoteComplete(got.result.totals.total, got.result.lines.length);
        }
      } else setFailed(true);
    }, DEBOUNCE_MS);
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [requestKey, counts.total, tooMany]);

  // The first change the shopper makes (the answers or the budget) starts a Quick quote.
  useEffect(() => {
    const now = `${requestKey}|${budget}`;
    if (seen.current === now) return;
    seen.current = now;
    trackBuilderStart("quick_quote");
  }, [requestKey, budget]);

  const toggle = (spot: Spot) =>
    setSpots((s) => (s.includes(spot) ? s.filter((x) => x !== spot) : [...s, spot]));
  const fullBuilder = `${builderHref}?p=${encodeState({
    answers: {
      place,
      cameras: { indoor: counts.indoor, outdoor: counts.outdoor },
      ...(wish.colour_at_night ? { colour_at_night: true } : {}),
      ...(wish.audio ? { audio: true } : {}),
      ...(wish.has_recorder
        ? {
            has_recorder: true,
            ...(wish.recorder_channels ? { recorder_channels: wish.recorder_channels } : {}),
          }
        : {}),
    },
    picks: {},
    step: 2,
  })}`;
  const status = result ? budgetStatus(result.totals.items, budget) : "none";
  const card =
    "flex min-w-0 flex-col gap-4 rounded-card border border-line-default bg-surface-card p-5 md:p-6";
  const chip = (on: boolean) =>
    cx(
      "inline-flex min-h-11 items-center gap-2 rounded-lg border px-3 text-body font-semibold md:min-h-10",
      on
        ? "border-brand-primary bg-brand-primary text-brand-on-primary"
        : "border-line-default bg-surface-card text-fg-primary hover:border-brand-primary",
      focus,
    );

  return (
    <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_--spacing(100)]">
      <div className="flex flex-col gap-5">
        <fieldset className={card}>
          <legend className="sr-only">{t("q1")}</legend>
          <p aria-hidden className="text-h3 text-fg-primary">
            1. {t("q1")}
          </p>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            {PLACES.map((p) => (
              <button
                key={p}
                type="button"
                aria-pressed={place === p}
                onClick={() => setPlace(p)}
                className={cx(
                  "flex min-h-20 flex-col items-center justify-center gap-1 rounded-card border p-3 text-center",
                  place === p
                    ? "border-brand-primary bg-brand-primary text-brand-on-primary"
                    : "border-line-default bg-surface-card text-fg-primary hover:border-brand-primary",
                  focus,
                )}
              >
                <span className="text-body font-semibold">{t(`place_${p}`)}</span>
                <span className="text-caption opacity-80">
                  {t("placeRange", { range: PLACE_RANGE[p] })}
                </span>
              </button>
            ))}
          </div>
        </fieldset>

        <fieldset className={card}>
          <legend className="sr-only">{t("q2")}</legend>
          <p aria-hidden className="text-h3 text-fg-primary">
            2. {t("q2")}
          </p>
          <p className="text-body text-fg-secondary">{t("q2Text")}</p>
          <div className="flex flex-wrap gap-2">
            {SPOTS.map(([spot, where]) => (
              <button
                key={spot}
                type="button"
                aria-pressed={spots.includes(spot)}
                onClick={() => toggle(spot)}
                className={chip(spots.includes(spot))}
              >
                {spots.includes(spot) ? <IconCheck size={16} /> : null}
                {t(`spot_${spot}`)}
                <span className="text-caption font-normal opacity-80">{t(where)}</span>
              </button>
            ))}
          </div>
          {/* Places not in the list above: the same [−] n [+] stepper as the full builder. */}
          <div className="grid gap-3 md:grid-cols-2">
            {(["indoor", "outdoor"] as const).map((where) => (
              <div
                key={where}
                data-testid={`extra-${where}`}
                className="flex items-center justify-between gap-3 rounded-card border border-line-default p-3"
              >
                <span className="flex flex-col">
                  <span className="text-body font-semibold text-fg-primary">
                    {t(where === "indoor" ? "extraIndoor" : "extraOutdoor")}
                  </span>
                  <span className="text-caption text-fg-secondary">{t("extraHint")}</span>
                </span>
                <span className="inline-flex items-center gap-2">
                  <button
                    type="button"
                    aria-label={t(where === "indoor" ? "removeIndoor" : "removeOutdoor")}
                    disabled={!extra[where]}
                    onClick={() => setExtra((e) => ({ ...e, [where]: Math.max(0, e[where] - 1) }))}
                    className={cx(
                      "inline-flex size-11 items-center justify-center rounded-md border border-line-strong disabled:opacity-40 md:size-9",
                      focus,
                    )}
                  >
                    <IconMinus size={16} />
                  </button>
                  <output
                    data-testid={`extra-count-${where}`}
                    className="min-w-8 text-center text-h3 tabular-nums"
                  >
                    {formatNumber(extra[where])}
                  </output>
                  <button
                    type="button"
                    aria-label={t(where === "indoor" ? "addIndoor" : "addOutdoor")}
                    onClick={() => setExtra((e) => ({ ...e, [where]: e[where] + 1 }))}
                    className={cx(
                      "inline-flex size-11 items-center justify-center rounded-md border border-line-strong md:size-9",
                      focus,
                    )}
                  >
                    <IconPlus size={16} />
                  </button>
                </span>
              </div>
            ))}
          </div>
          <p
            data-testid="camera-count"
            aria-live="polite"
            className="rounded-card bg-surface-page px-3 py-2 text-body font-semibold text-fg-primary"
          >
            {counts.total
              ? t("countLine", {
                  count: counts.total,
                  n: formatNumber(counts.total),
                  outdoor: formatNumber(counts.outdoor),
                  indoor: formatNumber(counts.indoor),
                })
              : t("pickPlaces")}
          </p>
        </fieldset>

        <fieldset className={card}>
          <legend className="sr-only">{t("q3")}</legend>
          <p aria-hidden className="text-h3 text-fg-primary">
            3. {t("q3")}
          </p>
          <div className="flex flex-wrap gap-2" role="group" aria-label={t("wishes")}>
            {(["colour_at_night", "audio", "has_recorder"] as const).map((k) => (
              <button
                key={k}
                type="button"
                aria-pressed={wish[k]}
                onClick={() => setWish((w) => ({ ...w, [k]: !w[k] }))}
                className={chip(wish[k])}
              >
                {wish[k] ? <IconCheck size={16} /> : null}
                {t(`wish_${k}`)}
              </button>
            ))}
          </div>
          {wish.has_recorder ? (
            <div
              className="flex flex-wrap items-center gap-2"
              role="group"
              aria-label={t("ownChannels")}
            >
              <span className="text-body text-fg-primary">{t("ownChannels")}:</span>
              {[...RECORDER_CHANNELS, null].map((ch) => (
                <button
                  key={String(ch)}
                  type="button"
                  aria-pressed={wish.recorder_channels === ch}
                  onClick={() => setWish((w) => ({ ...w, recorder_channels: ch }))}
                  className={chip(wish.recorder_channels === ch)}
                >
                  {ch === null ? t("notSure") : t("channelsChip", { n: formatNumber(ch) })}
                </button>
              ))}
            </div>
          ) : null}
          <div className="flex flex-wrap items-center gap-2" role="group" aria-label={t("budget")}>
            <span className="text-body font-semibold text-fg-primary">{t("budget")}:</span>
            {BUDGETS.map((b) => (
              <button
                key={String(b)}
                type="button"
                aria-pressed={budget === b}
                onClick={() => setBudget(b)}
                className={chip(budget === b)}
              >
                {b === null ? t("budgetNone") : t("budgetUpTo", { price: formatPrice(b) })}
              </button>
            ))}
          </div>
        </fieldset>

        <p
          className={cx(
            "flex gap-2 rounded-card border border-line-default p-4 text-body",
            tooMany
              ? "bg-status-warning-soft text-fg-primary"
              : "bg-surface-card text-fg-secondary",
          )}
        >
          <IconInfo size={18} className="mt-0.5 shrink-0" />
          <span>
            {t("surveyNote")}{" "}
            <a
              href={contact}
              className={cx("rounded-xs font-semibold text-brand-primary-text underline", focus)}
            >
              {t("talkEngineer")}
            </a>
          </span>
        </p>
      </div>

      <div className={cx(card, "lg:sticky lg:top-24")} aria-busy={busy}>
        {failed || !result || !counts.total || tooMany ? (
          <p className="text-body text-fg-secondary">
            {!counts.total ? t("pickPlaces") : tooMany ? t("surveyNote") : t("unavailable")}
          </p>
        ) : (
          <PackageSummary
            result={result}
            title={t("quoteTitle")}
            context={t("camerasCount", {
              count: counts.total,
              n: formatNumber(counts.total),
            })}
            compact
            busy={busy}
            // Installation priced over the phone: ask for the call (issue 610).
            installAsk={
              <LeadRequest kind="engineer" testId="installation-ask">
                {t("talkEngineer")}
              </LeadRequest>
            }
            incompleteActions={
              <a
                href={contact}
                className={cx(
                  "self-start rounded-xs text-body font-semibold text-brand-primary-text underline",
                  focus,
                )}
              >
                {t("askEngineer")}
              </a>
            }
          >
            {status !== "none" ? (
              <p
                data-testid="budget-status"
                className={cx(
                  "text-caption",
                  status === "within" ? "text-status-success-text" : "text-status-warning-text",
                )}
              >
                {status === "within" ? t("withinBudget") : t("overBudget")}
              </p>
            ) : null}
            <AddPackage
              source={{
                kind: "quick",
                req: request,
              }}
              totals={{ value: result.totals.total, lines: result.lines.length }}
              disabled={busy || result.status !== "ok"}
            />
            <a
              href={fullBuilder}
              className={cx(
                "inline-flex min-h-11 items-center justify-center rounded-button border border-line-strong px-4 text-body font-semibold text-fg-primary hover:bg-surface-page",
                focus,
              )}
            >
              {t("customiseFull")}
            </a>
          </PackageSummary>
        )}
      </div>
    </div>
  );
}
