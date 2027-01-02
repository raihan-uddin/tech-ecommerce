"use client";

import type { BuildResult, Picks, SystemType } from "@technova/clients/builder";
import { Button, cx, formatNumber, formatPrice, Modal, useOptionalToast } from "@technova/ui";
import {
  IconCheck,
  IconChevronDown,
  IconChevronLeft,
  IconChevronRight,
  IconMinus,
  IconPlus,
  IconRefresh,
  IconShare,
} from "@technova/ui/icons";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import { evaluatePackage } from "../../lib/actions/builder.ts";
import {
  applyFix,
  byMetre,
  chosenAnswers,
  DEFAULT_STATE,
  decodeState,
  encodeState,
  MAX_CAMERAS,
  seenPrices,
  STEPS,
  withPlace,
  type BuilderState,
} from "../../lib/builder/state.ts";
import { surveyLabelKey } from "../../lib/builder/packages.ts";
import { builderLink, whatsappShareHref } from "../../lib/builder/share.ts";
import {
  trackBuilderStart,
  trackBuilderStep,
  trackQuotePdf,
  trackShareLinkCreate,
} from "../analytics/builder-events.ts";
import { AddPackage } from "./AddPackage.tsx";
import { EmailQuote } from "./EmailQuote.tsx";
import { SavePackage } from "./SavePackage.tsx";
import {
  AccessoriesStep,
  CameraChoice,
  PlaceStep,
  PrioritiesField,
  RecorderStep,
  ReviewStep,
  StorageStep,
  SystemStep,
} from "./BuilderSteps.tsx";
import { LeadRequest } from "./LeadRequest.tsx";
import { PackageSummary } from "./PackageSummary.tsx";

const STORAGE_KEY = "tn_builder_cctv";
const DEBOUNCE_MS = 300;
const focus =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";
const card =
  "flex min-w-0 flex-col gap-4 rounded-card border border-line-default bg-surface-card p-5 md:p-6";

function saveLocal(state: BuilderState) {
  try {
    // Never the cart package being edited: a later visit builds a new package, not a replacement.
    const own = { answers: state.answers, picks: state.picks, step: state.step };
    window.localStorage.setItem(STORAGE_KEY, encodeState(own));
  } catch {
    // Private mode or a full store: the URL still holds the answers.
  }
}

function readLocal(): BuilderState | null {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    return raw ? decodeState(raw) : null;
  } catch {
    return null;
  }
}

/**
 * The CCTV builder's frame (P-02 225:7112, tablet P-12 244:14587, phone sheet PM-02 228:9418;
 * issue 582): title with the context line, Start over and Save & share link, the 7-step stepper,
 * Back / Next, and "Your package" beside it (a bar and a bottom sheet below lg). Answers live in
 * the URL (`?p=`) and in this browser, so a refresh or a shared link keeps them; every change is
 * priced again by the server with the prices the customer saw (`seen_prices`). Needs the
 * "builder" and "cart" messages.
 */
export function BuilderShell({
  initialState,
  initialResult,
  fromLink,
  contact,
  whatsapp,
  pageUrl,
  signedIn = false,
}: {
  initialState: BuilderState;
  /** The package for `initialState`, priced on the server (null: the API was down). */
  initialResult: BuildResult | null;
  /** The page was opened with `?p=`: a shared link wins over what this browser saved. */
  fromLink: boolean;
  /** "Ask an engineer" / "Request a product": the hotline (tel:) or the contact page. */
  contact: string;
  /** The shop's WhatsApp link (https://wa.me/…), when it has one. */
  whatsapp: string | null;
  /** This builder page's absolute URL, without a query (the WhatsApp share's link). */
  pageUrl: string;
  /** A customer session cookie is set: "Email me this quote" instead of its sign-in link. */
  signedIn?: boolean;
}) {
  const locale = useLocale();
  const t = useTranslations("builder");
  const toast = useOptionalToast();
  const [state, setState] = useState(initialState);
  const [result, setResult] = useState(initialResult);
  const [failed, setFailed] = useState(initialResult === null);
  const [busy, setBusy] = useState(false);
  const [sheet, setSheet] = useState(false);
  // The answers and picks without the step: what a price belongs to.
  const key = encodeState({ ...state, step: 1 });
  // The answers `result` was priced for (set when the answer arrives, never before; null: no
  // price yet). Until a new price comes back (or when it fails), the steps show the shopper's
  // own answers, not the old result's.
  const priced = useRef(initialResult ? key : null);
  const [pricedFor, setPricedFor] = useState(priced.current);
  // "Try again" after a failed price asks once more for the same answers.
  const [attempt, setAttempt] = useState(0);
  const shown = useRef(initialResult);
  shown.current = result;
  const asked = useRef(state);
  asked.current = state;

  // A saved package in this browser comes back when the page has no shared link.
  useEffect(() => {
    if (fromLink) return;
    const saved = readLocal();
    if (saved) setState(saved);
  }, [fromLink]);

  // Each change is kept in the URL and this browser.
  useEffect(() => {
    const url = new URL(window.location.href);
    url.searchParams.set("p", encodeState(state));
    window.history.replaceState(window.history.state, "", url);
    saveLocal(state);
  }, [state]);

  // New answers (not a step change) are priced again. A request is dropped only when the answers
  // change again, so the last answers always get their price or a message (issue 2102).
  useEffect(() => {
    if (key === priced.current) {
      // Back at the answers the shown package was priced for.
      setBusy(false);
      setFailed(false);
      return;
    }
    setBusy(true);
    let live = true;
    const timer = window.setTimeout(async () => {
      const { answers, picks } = asked.current;
      const got = await evaluatePackage({ answers, picks }, seenPrices(shown.current)).catch(
        () => ({ error: "unavailable" as const }),
      );
      if (!live) return;
      setBusy(false);
      if ("result" in got) {
        priced.current = key;
        setResult(got.result);
        setPricedFor(key);
        setFailed(false);
      } else setFailed(true);
    }, DEBOUNCE_MS);
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [key, attempt]);

  const { answers } = state;
  const cameras = answers.cameras.indoor + answers.cameras.outdoor;
  const step = STEPS[state.step - 1]!;
  // The shopper's own changes (not the saved package coming back on load) start the builder.
  const change: typeof setState = (u) => {
    trackBuilderStart("cctv");
    setState(u);
  };
  const go = (n: number) => {
    if (n !== state.step) trackBuilderStep(n);
    change((s) => ({ ...s, step: n }));
  };
  const setAnswers = (next: Partial<BuilderState["answers"]>) =>
    change((s) => {
      // A new place brings its starting camera count (unless the customer changed the count).
      const placed = next.place ? withPlace(s, next.place) : s;
      return { ...placed, answers: { ...placed.answers, ...next } };
    });
  const setPick = <K extends keyof Picks>(role: K, value: Picks[K] | undefined) =>
    change((s) => {
      const picks = { ...s.picks };
      if (value === undefined) delete picks[role];
      else picks[role] = value;
      return { ...s, picks };
    });
  const setCount = (where: "indoor" | "outdoor", by: number) =>
    change((s) => {
      const value = Math.max(0, s.answers.cameras[where] + by);
      const other = s.answers.cameras[where === "indoor" ? "outdoor" : "indoor"];
      if (value + other > MAX_CAMERAS) return s;
      // The camera picks were for the old count: the engine picks again.
      const picks = { ...s.picks };
      delete picks.cameras;
      return {
        ...s,
        picks,
        answers: { ...s.answers, cameras: { ...s.answers.cameras, [where]: value } },
      };
    });
  // The engine's answers win once they are for these answers (it can change the system from the
  // camera picks); while a new price is pending or failed, the shopper's own choices show.
  const fresh = !failed && pricedFor === key;
  const shownResult =
    result && !fresh
      ? { ...result, answers: { ...result.answers, ...chosenAnswers(answers) } }
      : result;
  const stepProps = { state, result: shownResult, setAnswers, setPick };
  const context = t("contextLine", {
    place: t(`place_${answers.place}`),
    count: cameras,
    n: formatNumber(cameras),
  });
  const share = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      trackShareLinkCreate();
      toast?.({ variant: "success", tone: "dark", message: t("linkCopied") });
    } catch {
      // No clipboard: the address bar already holds the link.
    }
  };
  // Built from the state and the page's URL, never `window` during render (issue 1519).
  const waText =
    result && whatsapp
      ? whatsappShareHref(
          whatsapp,
          [
            t("whatsappText"),
            ...result.lines.map((l) =>
              byMetre(l.role)
                ? `${l.title} · ${t("metres", { n: formatNumber(l.quantity) })}`
                : `${l.quantity} × ${l.title}`,
            ),
            `${t("total")}: ${formatPrice(result.totals.total)}`,
          ],
          builderLink(pageUrl, state),
        )
      : null;
  // The shop's site survey (admin: off | free | paid): no button at all when off.
  const surveyText = surveyLabelKey(result);
  const surveyLabel = surveyText
    ? surveyText.fee !== null
      ? t(surveyText.key, { fee: formatPrice(surveyText.fee) })
      : t(surveyText.key)
    : null;
  const textLink = cx(
    "self-start rounded-xs text-body font-semibold text-brand-primary-text underline",
    focus,
  );
  // Survey and engineer requests carry this package (issue 610).
  const pkg = { answers: state.answers, picks: state.picks };
  const incomplete = (
    <>
      {result?.actions.includes("request_product") ? (
        <a href={contact} className={textLink}>
          {t("requestProduct")}
        </a>
      ) : (
        <LeadRequest kind="engineer" pkg={pkg} linkClassName={textLink}>
          {t("askEngineer")}
        </LeadRequest>
      )}
      {surveyLabel && result?.actions.includes("site_survey") ? (
        <LeadRequest kind="site_survey" pkg={pkg} linkClassName={textLink}>
          {surveyLabel}
        </LeadRequest>
      ) : null}
    </>
  );
  // Installation priced over the phone: ask for the call (replaces the interim phone and
  // WhatsApp buttons of issue 1328).
  const installAsk = (
    <LeadRequest kind="engineer" pkg={pkg} testId="installation-ask">
      {t("talkEngineer")}
    </LeadRequest>
  );
  // One source for every "add package" button, so Edit in builder (state.replace) swaps the cart's
  // package instead of adding a second one (issue 1345).
  const addTotals = result ? { value: result.totals.total, lines: result.lines.length } : undefined;
  const packageSource = {
    kind: "full" as const,
    state: { answers: state.answers, picks: state.picks, replace: state.replace },
  };
  // Before the customer reaches Cameras the package is the place's starting sample: say so, and
  // offer the next step instead of the cart.
  const preview = state.step < STEPS.indexOf("cameras") + 1 && !state.picks.cameras;
  // No price for these answers: it is on its way, or it failed and can be asked again.
  const noPrice = (
    <div className="flex flex-col items-start gap-3">
      <p role="status" className="text-body text-fg-secondary">
        {busy ? t("updating") : t("unavailable")}
      </p>
      {busy ? null : (
        <Button
          variant="secondary"
          icon={<IconRefresh size={16} />}
          onClick={() => setAttempt((n) => n + 1)}
        >
          {t("retry")}
        </Button>
      )}
    </div>
  );
  // The bars under the page never show the total of other answers.
  const barResult = failed ? null : result;
  const summary = (id: string, collapseLines = false) =>
    result && !failed ? (
      <PackageSummary
        result={result}
        title={preview ? t("samplePackage") : t("yourPackage")}
        // The desktop sidebar sits beside the page header, which already says this.
        context={collapseLines ? undefined : context}
        busy={busy}
        preview={preview}
        collapseLines={collapseLines}
        onFix={(fix) => change((s) => ({ ...s, picks: applyFix(s.picks, fix) }))}
        incompleteActions={incomplete}
        installAsk={installAsk}
      >
        {preview ? (
          <Button onClick={() => go(state.step + 1)} data-testid="package-preview-next">
            {t("next", { step: t(`step_${STEPS[state.step]!}`) })}
          </Button>
        ) : (
          <AddPackage
            source={packageSource}
            totals={addTotals}
            disabled={busy || result.status !== "ok"}
            label={busy ? t("updating") : t("addPackage")}
          />
        )}
        {!preview && result.status === "ok" && !busy ? (
          // The PDF quotation (issue 597): priced again by the server from this state.
          <a
            id={`${id}-pdf`}
            href={`/api/builder/quote?locale=${locale}&p=${encodeState(state)}`}
            download
            onClick={() => trackQuotePdf(result.totals.total)}
            className={cx(
              "inline-flex min-h-11 items-center justify-center rounded-button border border-line-strong px-4 text-body font-semibold text-fg-primary hover:bg-surface-page",
              focus,
            )}
          >
            {t("quotePdf")}
          </a>
        ) : null}
        {result.status === "blocked" ? (
          <p className="text-caption text-status-danger-text">{t("blockedText")}</p>
        ) : null}
        {waText && !preview ? (
          <a
            id={`${id}-wa`}
            href={waText}
            target="_blank"
            rel="noopener"
            className={cx(
              "inline-flex min-h-11 items-center justify-center rounded-button border border-line-strong px-4 text-body font-semibold text-fg-primary hover:bg-surface-page",
              focus,
            )}
          >
            {t("whatsapp")}
          </a>
        ) : null}
        {step === "review" && result.status === "ok" ? (
          // Email the PDF quotation to the account's own address (issue 603).
          <EmailQuote state={state} signedIn={signedIn} />
        ) : null}
      </PackageSummary>
    ) : (
      noPrice
    );

  return (
    <div className="flex flex-col gap-5 pb-40 md:pb-24 lg:pb-0">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h1 className="text-h1 text-fg-primary">{t("builderTitle")}</h1>
          <p className="text-body text-fg-secondary">{context}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            variant="secondary"
            icon={<IconRefresh size={16} />}
            onClick={() => change(DEFAULT_STATE)}
          >
            {t("startOver")}
          </Button>
          <Button variant="secondary" icon={<IconShare size={16} />} onClick={share}>
            {t("share")}
          </Button>
        </div>
      </header>

      {/* Phones (PM-01): "Step 2 of 7 · Cameras" and a progress bar; the stepper from md up. */}
      <div className="flex flex-col gap-1.5 md:hidden" data-testid="step-progress">
        <p className="text-caption font-semibold text-brand-primary-text">
          {t("stepOf", { n: String(state.step), total: String(STEPS.length) })} ·{" "}
          {t(`step_${step}`)}
        </p>
        <div aria-hidden className="h-1.5 overflow-hidden rounded-full bg-line-default">
          <div
            className="h-full rounded-full bg-brand-primary"
            style={{ width: `${(state.step / STEPS.length) * 100}%` }}
          />
        </div>
      </div>
      <nav
        aria-label={t("steps")}
        className="overflow-x-auto rounded-card border border-line-default bg-surface-card p-3 max-md:hidden"
      >
        <ol className="flex min-w-max items-center gap-2">
          {STEPS.map((s, i) => {
            const n = i + 1;
            const done = n < state.step;
            const current = n === state.step;
            return (
              <li key={s} className="flex items-center gap-2">
                <button
                  type="button"
                  aria-current={current ? "step" : undefined}
                  onClick={() => go(n)}
                  className={cx(
                    "inline-flex min-h-11 items-center gap-2 rounded-full px-2 text-body md:min-h-9",
                    current ? "font-semibold text-fg-primary" : "text-fg-secondary",
                    focus,
                  )}
                >
                  <span
                    aria-hidden
                    className={cx(
                      "flex size-6 items-center justify-center rounded-full text-caption font-semibold",
                      done || current
                        ? "bg-brand-primary text-brand-on-primary"
                        : "border border-line-strong text-fg-secondary",
                    )}
                  >
                    {done ? <IconCheck size={14} /> : n}
                  </span>
                  {t(`step_${s}`)}
                </button>
                {n < STEPS.length ? <span aria-hidden className="h-px w-6 bg-line-strong" /> : null}
              </li>
            );
          })}
        </ol>
      </nav>

      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_--spacing(100)]">
        <div className="flex flex-col gap-5">
          {step === "place" ? (
            <div className={card}>
              <PlaceStep state={state} result={result} setAnswers={setAnswers} />
            </div>
          ) : step === "cameras" ? (
            <fieldset className={card}>
              <legend className="float-left w-full text-h3 text-fg-primary">
                {t("camerasQuestion")}
              </legend>
              <p className="text-body text-fg-secondary">{t("camerasText")}</p>
              <div className="grid gap-3 md:grid-cols-2">
                {(["indoor", "outdoor"] as const).map((where) => (
                  <div
                    key={where}
                    className="flex items-center justify-between gap-3 rounded-card border border-line-default p-4"
                  >
                    <span className="flex flex-col">
                      <span className="text-body font-semibold text-fg-primary">{t(where)}</span>
                      <span className="text-caption text-fg-secondary">
                        {t(where === "indoor" ? "indoorHint" : "outdoorHint")}
                      </span>
                    </span>
                    <span className="inline-flex items-center gap-2">
                      <button
                        type="button"
                        aria-label={t("decrease", { where: t(where) })}
                        disabled={!answers.cameras[where]}
                        onClick={() => setCount(where, -1)}
                        className={cx(
                          "inline-flex size-11 items-center justify-center rounded-md border border-line-strong disabled:opacity-40 md:size-9",
                          focus,
                        )}
                      >
                        <IconMinus size={16} />
                      </button>
                      <output
                        data-testid={`count-${where}`}
                        className="min-w-8 text-center text-h3 tabular-nums"
                      >
                        {formatNumber(answers.cameras[where])}
                      </output>
                      <button
                        type="button"
                        aria-label={t("increase", { where: t(where) })}
                        disabled={cameras >= MAX_CAMERAS}
                        onClick={() => setCount(where, 1)}
                        className={cx(
                          "inline-flex size-11 items-center justify-center rounded-md border border-line-strong disabled:opacity-40 md:size-9",
                          focus,
                        )}
                      >
                        <IconPlus size={16} />
                      </button>
                    </span>
                  </div>
                ))}
              </div>
              <PrioritiesField state={state} setAnswers={setAnswers} />
              {!answers.has_recorder ? (
                <p data-testid="spare-channels-note" className="text-caption text-fg-secondary">
                  {t("spareChannelsNote")}
                </p>
              ) : null}
              <CameraChoice state={state} result={result} setPick={setPick} />
            </fieldset>
          ) : step === "system" ? (
            <div className={card}>
              <SystemStep
                chosen={shownResult?.answers.system ?? answers.system ?? null}
                suggested={shownResult?.suggested_system ?? null}
                choose={(sys: SystemType) =>
                  change((s) => ({ ...s, picks: {}, answers: { ...s.answers, system: sys } }))
                }
              />
            </div>
          ) : step === "review" ? (
            <div className={card}>
              {result && !failed ? (
                <ReviewStep
                  result={result}
                  go={go}
                  installAsk={installAsk}
                  actions={
                    <>
                      <AddPackage
                        source={packageSource}
                        totals={addTotals}
                        disabled={busy || result.status !== "ok"}
                        label={busy ? t("updating") : t("addAll")}
                        // Phones add from the bar below: one button, no double add.
                        className="max-md:hidden"
                      />
                      {surveyLabel ? (
                        <LeadRequest kind="site_survey" pkg={pkg} testId="survey-button">
                          {surveyLabel}
                        </LeadRequest>
                      ) : null}
                      {/* Saved packages in the account (issue 925); drafts too. */}
                      <SavePackage state={state} />
                    </>
                  }
                />
              ) : (
                noPrice
              )}
            </div>
          ) : (
            <div className={card}>
              {step === "recorder" ? (
                <RecorderStep {...stepProps} go={go} />
              ) : step === "storage" ? (
                <StorageStep {...stepProps} />
              ) : (
                <AccessoriesStep {...stepProps} />
              )}
            </div>
          )}

          {/* Phones: Next lives in the dark bottom bar; Back stays in content on steps 2–7.
              Tablet and desktop keep the full Back / Step N of 7 / Next row. */}
          <div
            className={cx(
              "flex flex-wrap items-center justify-between gap-3",
              state.step === 1 && "max-md:hidden",
            )}
          >
            {state.step > 1 ? (
              <Button
                variant="secondary"
                icon={<IconChevronLeft size={16} />}
                onClick={() => go(state.step - 1)}
                className="max-md:flex-1 max-md:whitespace-normal"
              >
                {t("back", { step: t(`step_${STEPS[state.step - 2]!}`) })}
              </Button>
            ) : (
              <span />
            )}
            <span className="text-caption text-fg-secondary max-md:hidden">
              {t("stepOf", { n: String(state.step), total: String(STEPS.length) })}
            </span>
            {state.step < STEPS.length ? (
              <Button onClick={() => go(state.step + 1)} className="max-md:hidden">
                {t("next", { step: t(`step_${STEPS[state.step]!}`) })}
                <IconChevronRight size={16} />
              </Button>
            ) : (
              <span />
            )}
          </div>
        </div>

        <aside className={cx(card, "max-lg:hidden lg:sticky lg:top-24")} aria-busy={busy}>
          {summary("side", true)}
        </aside>
      </div>

      {/* Phones (PM-01, issue 1343): dark bar above BottomNav with count + total (opens sheet)
          and Next (or Add all to cart on step 7). */}
      <div
        data-testid="phone-package-bar"
        data-builder-phone-bar=""
        className="fixed inset-x-0 bottom-16.25 z-30 flex items-center justify-between gap-3 bg-surface-dark px-gutter py-2.5 text-fg-inverse shadow-sticky focus-inverse md:hidden"
      >
        <button
          type="button"
          aria-haspopup="dialog"
          onClick={() => setSheet(true)}
          className={cx(
            "flex min-h-11 min-w-0 flex-1 flex-col items-start justify-center rounded-button text-start large-text:min-w-min",
            focus,
          )}
        >
          <span className="inline-flex max-w-full items-center gap-1 text-caption text-fg-inverse-muted">
            <span className="truncate">
              {t("sheetBar", {
                cameras,
                n: formatNumber(cameras),
                items: barResult?.lines.length ?? 0,
                m: formatNumber(barResult?.lines.length ?? 0),
              })}
            </span>
            <IconChevronDown size={14} className="shrink-0 rotate-180" />
          </span>
          <span
            data-testid="phone-bar-total"
            className="text-price-sm font-bold text-fg-inverse tabular-nums"
          >
            {barResult ? formatPrice(barResult.totals.total) : "—"}
          </span>
        </button>
        {state.step < STEPS.length ? (
          <Button onClick={() => go(state.step + 1)} disabled={!result} className="shrink-0">
            {t("nextShort")}
            <span aria-hidden>→</span>
          </Button>
        ) : (
          <div className="flex shrink-0 flex-col items-end large-text:shrink">
            <AddPackage
              source={packageSource}
              totals={addTotals}
              disabled={busy || !barResult || barResult.status !== "ok"}
              label={busy ? t("updating") : t("addAll")}
              block={false}
            />
          </div>
        )}
      </div>

      {/* Tablet (P-12): a bar with the count and total that opens the package sheet. */}
      <div
        data-builder-tablet-bar=""
        className="fixed inset-x-0 bottom-0 z-30 hidden border-t border-line-default bg-surface-card px-gutter py-3 shadow-sticky md:block lg:hidden"
      >
        <button
          type="button"
          aria-haspopup="dialog"
          aria-label={t("openPackage")}
          onClick={() => setSheet(true)}
          className={cx(
            "flex min-h-11 w-full items-center justify-between gap-3 rounded-button bg-brand-primary px-4 text-body font-semibold text-brand-on-primary",
            focus,
          )}
        >
          <span>
            {t("sheetBar", {
              cameras,
              n: formatNumber(cameras),
              items: barResult?.lines.length ?? 0,
              m: formatNumber(barResult?.lines.length ?? 0),
            })}
          </span>
          <span className="inline-flex items-center gap-1 tabular-nums">
            <IconChevronDown size={16} className="rotate-180" />
            {barResult ? formatPrice(barResult.totals.total) : ""}
          </span>
        </button>
      </div>
      <Modal
        open={sheet}
        onClose={() => setSheet(false)}
        title={t("yourPackage")}
        closeLabel={t("close")}
      >
        {summary("sheet")}
      </Modal>
    </div>
  );
}
