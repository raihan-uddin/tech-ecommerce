"use client";

import type { BuildResult, Check, L10n } from "@technova/clients/builder";
import { cx, formatNumber, formatPrice } from "@technova/ui";
import { IconCheck, IconChevronDown, IconInfo, IconX } from "@technova/ui/icons";
import { useLocale, useTranslations } from "next-intl";
import { useId, useState, type ReactNode } from "react";
import { byMetre, customerChecks } from "../../lib/builder/state.ts";
import { InstallationCall, type InstallCall } from "./InstallationCall.tsx";

const focus =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";

/** Lines shown before "Show all N items" (P-02 sidebar). */
const SHOWN = 5;

/** EN or বাংলা text from the API (Bangla may be empty until translated: then English). */
export function useText() {
  const locale = useLocale();
  return (t: L10n) => (locale === "bn" && t.bn ? t.bn : t.en);
}

function CheckRow({
  check,
  onFix,
  busy,
}: {
  check: Check;
  onFix?: ((fix: NonNullable<Check["fix"]>) => void) | undefined;
  busy?: boolean;
}) {
  const t = useTranslations("builder");
  const text = useText();
  const tone =
    check.level === "ok"
      ? "text-status-success-text"
      : check.level === "warn"
        ? "text-status-warning-text"
        : "text-status-danger-text";
  const Icon = check.level === "ok" ? IconCheck : check.level === "warn" ? IconInfo : IconX;
  const label =
    check.level === "ok" ? t("checkOk") : check.level === "warn" ? t("checkWarn") : t("checkBlock");
  return (
    <li data-check={check.id} data-level={check.level} className="flex gap-2 text-caption">
      <Icon size={14} className={cx("mt-0.5 shrink-0", tone)} />
      <span className="flex flex-col gap-1 text-fg-primary">
        <span>
          <span className="sr-only">{label}: </span>
          {text(check.message)}
          {check.price_change ? (
            <span className="text-fg-secondary">
              {" "}
              (
              {t("priceChange", {
                from: formatPrice(check.price_change.from),
                to: formatPrice(check.price_change.to),
              })}
              )
            </span>
          ) : null}
        </span>
        {check.fix && onFix ? (
          <button
            type="button"
            disabled={busy}
            onClick={() => onFix(check.fix!)}
            className={cx(
              "self-start rounded-xs font-semibold text-brand-primary-text underline disabled:opacity-50",
              focus,
            )}
          >
            {text(check.fix.label)}
            {check.fix.price_difference
              ? ` (${check.fix.price_difference > 0 ? "+" : "−"}${formatPrice(Math.abs(check.fix.price_difference))})`
              : ""}
          </button>
        ) : null}
      </span>
    </li>
  );
}

/**
 * The package as the engine priced it (P-02 sidebar, PM-02 sheet, P-00 quote card): lines with
 * "auto" tags, parts subtotal, installation, total, the compatibility checks with their one-tap
 * fixes, the parts the engine swapped and why, the recording estimate and the quote note. Every
 * amount is the API's; nothing is added up here. `children`: the buttons under it.
 */
export function PackageSummary({
  result,
  title,
  context,
  onFix,
  busy,
  compact,
  collapseLines = false,
  incompleteActions,
  call,
  whatsapp,
  preview = false,
  children,
}: {
  result: BuildResult;
  title: string;
  /** "Home · 4 cameras · HD analog" under the title. */
  context?: string;
  onFix?: (fix: NonNullable<Check["fix"]>) => void;
  /** A new answer is on its way: fixes wait. */
  busy?: boolean;
  /** The Quick quote card: no swaps or storage details. */
  compact?: boolean;
  /** Desktop sidebar (P-02): collapse the item list behind "Show N items" by default. */
  collapseLines?: boolean;
  /** What an incomplete package offers instead (Request product, Ask an engineer). */
  incompleteActions?: ReactNode;
  /** The shop's hotline and WhatsApp, shown while installation is priced over the phone. */
  call?: InstallCall | null;
  whatsapp?: string | null;
  /**
   * A sample before the customer has chosen cameras (steps 1-2): a note instead of the checks and
   * the recording estimate, so it does not read as their finished package.
   */
  preview?: boolean;
  children?: ReactNode;
}) {
  const t = useTranslations("builder");
  const text = useText();
  const linesId = useId();
  const [all, setAll] = useState(false);
  const showList = !collapseLines || all;
  const lines = collapseLines || all ? result.lines : result.lines.slice(0, SHOWN);
  const { installation, totals, storage } = result;
  const storageShown = !compact && !preview && !!storage && storage.days_continuous !== null;
  // The recording estimate line below says the same as a passing storage_days check: one is enough.
  const checks = customerChecks(result.checks).filter(
    (c) => !(storageShown && c.id === "storage_days" && c.level === "ok"),
  );
  const problems = checks.filter((c) => c.level !== "ok");
  // Sidebar: all-passed checks fold behind one line; any problem keeps the list open.
  const [checksOpen, setChecksOpen] = useState(false);
  const checksId = useId();
  const foldChecks = collapseLines && !problems.length;

  return (
    <section
      aria-label={title}
      data-testid="package-summary"
      data-status={result.status}
      className="flex flex-col gap-3"
    >
      <header className="flex flex-col gap-0.5">
        <h2 className="text-h3 text-fg-primary">{title}</h2>
        {context ? <p className="text-caption text-fg-secondary">{context}</p> : null}
        {preview ? (
          <p className="text-caption text-fg-secondary" data-testid="package-preview-note">
            {t("sampleNote")}
          </p>
        ) : null}
      </header>

      {result.status === "incomplete" ? (
        <div className="flex flex-col gap-2 rounded-card bg-status-warning-soft p-3">
          <p className="text-body font-semibold text-fg-primary">{t("incompleteTitle")}</p>
          <p className="text-caption text-fg-secondary">{t("incompleteText")}</p>
          {incompleteActions}
        </div>
      ) : null}

      {result.lines.length && collapseLines ? (
        <button
          type="button"
          data-testid="package-lines-toggle"
          aria-expanded={all}
          aria-controls={all ? linesId : undefined}
          onClick={() => setAll((open) => !open)}
          className={cx(
            "inline-flex min-h-9 w-full items-center justify-between gap-2 rounded-button border border-line-default bg-surface-page px-3 py-1.5 text-caption font-semibold text-fg-primary hover:border-brand-primary hover:text-brand-primary-text",
            focus,
          )}
        >
          <span>
            {all
              ? t("hideItems", {
                  count: result.lines.length,
                  n: formatNumber(result.lines.length),
                })
              : t("showItems", {
                  count: result.lines.length,
                  n: formatNumber(result.lines.length),
                })}
          </span>
          <IconChevronDown
            size={16}
            className={cx("text-fg-secondary transition-transform", all && "rotate-180")}
          />
        </button>
      ) : null}

      {result.lines.length && showList ? (
        <ul
          id={collapseLines ? linesId : undefined}
          className="flex flex-col gap-2"
          data-testid="package-lines"
        >
          {lines.map((l) => (
            <li key={`${l.role}-${l.variant_id}`} className="flex items-start gap-3 text-caption">
              <span className="min-w-0 flex-1 text-fg-primary">
                {byMetre(l.role) ? (
                  <>
                    <span lang="en">{l.title}</span> ·{" "}
                    {t("metres", { n: formatNumber(l.quantity) })}
                  </>
                ) : (
                  <span lang="en">
                    {formatNumber(l.quantity)} × {l.title}
                  </span>
                )}
                {l.auto ? <span className="text-fg-muted"> · {t("auto")}</span> : null}
              </span>
              <span className="shrink-0 font-semibold text-fg-primary tabular-nums">
                {formatPrice(l.total)}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
      {!collapseLines && result.lines.length > SHOWN ? (
        <button
          type="button"
          aria-expanded={all}
          onClick={() => setAll(!all)}
          className={cx(
            "self-start rounded-xs text-caption font-semibold text-brand-primary-text",
            focus,
          )}
        >
          {all ? t("showFewer") : t("showAll", { n: String(result.lines.length) })}
        </button>
      ) : null}

      <dl className="flex flex-col gap-1.5 border-t border-line-default pt-3 text-body">
        <div className="flex justify-between gap-3">
          <dt className="text-fg-secondary">{t("partsSubtotal")}</dt>
          <dd data-testid="package-items" className="font-semibold tabular-nums">
            {formatPrice(totals.items)}
          </dd>
        </div>
        {installation.mode === "band" && installation.amount !== null ? (
          <div className="flex justify-between gap-3">
            <dt className="text-fg-secondary">{t("installationBand")}</dt>
            <dd className="font-semibold tabular-nums">{formatPrice(installation.amount)}</dd>
          </div>
        ) : installation.mode === "survey" ? (
          <div>
            <dt className="text-fg-secondary">
              {t(result.survey.mode === "off" ? "installationQuoted" : "installationSurvey")}
            </dt>
          </div>
        ) : installation.mode === "phone" ? (
          // Priced over the phone (shop setting): no amount, nothing added to the total.
          <div>
            <dt className="text-fg-secondary" data-testid="installation-phone">
              {t("installationPhone")}
            </dt>
            <dd className="mt-1.5">
              <InstallationCall call={call} whatsapp={whatsapp} />
            </dd>
          </div>
        ) : installation.mode === "self" ? (
          <div>
            <dt className="text-fg-secondary">{t("installationSelf")}</dt>
          </div>
        ) : null}
        {installation.extras.map((e) => (
          <div key={e.label.en} className="flex justify-between gap-3 text-caption">
            <dt className="text-fg-secondary">{text(e.label)}</dt>
            <dd className="tabular-nums">{formatPrice(e.amount)}</dd>
          </div>
        ))}
        {installation.quoted_separately.map((q) => (
          <div key={q.en} className="text-caption text-fg-secondary">
            <dt>{text(q)}</dt>
          </div>
        ))}
        <div className="flex items-baseline justify-between gap-3 pt-1">
          <dt className="text-h3 text-fg-primary">{t("total")}</dt>
          <dd data-testid="package-total" className="text-h2 text-fg-primary tabular-nums">
            {formatPrice(totals.total)}
          </dd>
        </div>
      </dl>

      {/* A sample still says what is wrong (a recorder they own that is too small, #1335). */}
      {checks.length && (!preview || problems.length) ? (
        <div className="flex flex-col gap-2 rounded-card bg-surface-page p-3">
          {foldChecks ? (
            <button
              type="button"
              aria-expanded={checksOpen}
              aria-controls={checksId}
              onClick={() => setChecksOpen((open) => !open)}
              data-testid="package-checks-toggle"
              className={cx(
                "flex min-h-6 items-center justify-between gap-2 rounded-xs text-start text-body font-semibold text-fg-primary",
                focus,
              )}
            >
              <span className="inline-flex items-center gap-2">
                <IconCheck size={14} className="text-status-success-text" />
                {t("checksPassed", { n: formatNumber(checks.length) })}
              </span>
              <IconChevronDown
                size={16}
                className={cx("text-fg-secondary transition-transform", checksOpen && "rotate-180")}
              />
            </button>
          ) : (
            <h3 className="text-body font-semibold text-fg-primary">
              {problems.length ? t("checksTitle") : t("allPassed")}
            </h3>
          )}
          <ul
            id={checksId}
            hidden={foldChecks && !checksOpen}
            className="flex flex-col gap-1.5"
            data-testid="package-checks"
          >
            {(compact ? checks.slice(0, 4) : checks).map((c, i) => (
              <CheckRow key={`${c.id}-${i}`} check={c} onFix={onFix} busy={busy} />
            ))}
          </ul>
        </div>
      ) : null}

      {!compact && !preview && result.swaps.length ? (
        <div className="flex flex-col gap-1.5">
          <h3 className="text-body font-semibold text-fg-primary">{t("swapsTitle")}</h3>
          <ul className="flex flex-col gap-1.5 text-caption" data-testid="package-swaps">
            {result.swaps.map((s, i) => (
              <li key={i} className="text-fg-secondary">
                <span lang="en" className="text-fg-primary">
                  {s.from ? (
                    <>
                      {s.from.title}
                      {s.from.price !== null ? ` (${formatPrice(s.from.price)})` : ""} →{" "}
                    </>
                  ) : null}
                  {s.to.title} ({formatPrice(s.to.price)})
                </span>
                {": "}
                {text(s.reason)}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {storageShown && storage && storage.days_continuous !== null ? (
        <p className="text-caption text-fg-secondary" data-testid="package-storage">
          <span className="font-semibold text-fg-primary">{t("storageTitle")}: </span>
          {t("storageLine", {
            continuous: formatNumber(storage.days_continuous),
            motion: formatNumber(storage.days_motion ?? storage.days_continuous),
          })}
        </p>
      ) : null}

      {children}

      <p className="text-caption text-fg-muted" data-testid="quote-note">
        {text(result.quote.note)}
      </p>
    </section>
  );
}
