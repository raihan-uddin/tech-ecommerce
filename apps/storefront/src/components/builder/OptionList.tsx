"use client";

import type { DiskOption, L10n, Option, OptionStep } from "@technova/clients/builder";
import { cx, formatNumber, formatPrice } from "@technova/ui";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useId, useRef, useState } from "react";
import { stepOptions } from "../../lib/actions/builder.ts";
import {
  CAMERAS_SHOWN,
  cameraFilterChoices,
  cameraView,
  recorderFilterChoices,
  NO_CAMERA_FILTERS,
  priceDifference,
  type BuilderState,
  type CameraFilters,
} from "../../lib/builder/state.ts";
import { href } from "../../lib/catalog/categories.ts";
import { useText } from "./PackageSummary.tsx";

const focusRing =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";

const filterChip = (on: boolean) =>
  cx(
    "inline-flex min-h-11 items-center rounded-lg border px-3 text-caption font-semibold md:min-h-9",
    on
      ? "border-brand-primary bg-brand-primary text-brand-on-primary"
      : "border-line-default bg-surface-card text-fg-primary hover:border-brand-primary",
    focusRing,
  );

const focusWithin =
  "has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-focus-ring";

/** Builder values worth showing on a card, in this order. */
const SHOWN_ATTRS = [
  "channels",
  "signal",
  "resolution_mp",
  "storage_tb",
  "poe_ports",
  "hdd_bays",
] as const;

/**
 * The choices of one step (P-02 steps 4-6): every product the API lists, as radio cards with
 * price, the change to the total and stock. Out-of-stock or incompatible ones stay listed but
 * disabled, with the API's reason. `none` adds a "None" choice (no PoE switch). Choosing one
 * calls `onChoose`; the package is then priced again by the shell. Needs the "builder" messages.
 */
export function OptionList({
  step,
  state,
  current,
  legend,
  onChoose,
  none,
  disks,
}: {
  step: OptionStep;
  state: Pick<BuilderState, "answers" | "picks">;
  /** The variant in the package now (null: none chosen / not needed). */
  current: string | null;
  legend: string;
  onChoose: (variantId: string | null) => void;
  /** Label of a "None" choice, when the role is optional. */
  none?: string;
  /** Storage step: the engine's estimate per disk (days, too small / recommended). */
  disks?: readonly DiskOption[];
}) {
  const t = useTranslations("builder");
  const text = useText();
  const locale = useLocale();
  const name = useId();
  const [list, setList] = useState<Option[] | null>(null);
  // Why there is nothing to choose, when that is expected (only 4G cameras: no recorder, #1350).
  const [note, setNote] = useState<L10n | null>(null);
  const [failed, setFailed] = useState(false);
  const [loading, setLoading] = useState(true);
  const key = JSON.stringify({ answers: state.answers, picks: state.picks });
  // Cameras (#1376): the best few first, filter chips, then "Show all".
  const [filters, setFilters] = useState<CameraFilters>(NO_CAMERA_FILTERS);
  const [all, setAll] = useState(false);
  const chipsRef = useRef<HTMLDivElement>(null);
  // Recorders get the same treatment (channel count and brand chips).
  const filterable = step === "cameras" || step === "recorder";
  const cameras = filterable && list ? cameraView(list, filters, current, all) : null;
  const choices =
    filterable && list
      ? step === "recorder"
        ? recorderFilterChoices(list)
        : cameraFilterChoices(list)
      : null;
  const noun = step === "recorder" ? "recorders" : "cameras";
  const setFilter = (next: Partial<CameraFilters>) => {
    setFilters((f) => ({ ...f, ...next }));
    setAll(false);
  };
  const shownList = cameras ? cameras.shown : (list ?? []);

  useEffect(() => {
    let live = true;
    setLoading(true);
    stepOptions(step, JSON.parse(key))
      .then((got) => {
        if (!live) return;
        setLoading(false);
        if ("result" in got) {
          setList(got.result.options);
          setNote(got.result.note ?? null);
          setFailed(false);
        } else setFailed(true);
      })
      .catch(() => {
        if (!live) return;
        setLoading(false);
        setFailed(true);
      });
    return () => {
      live = false;
    };
  }, [step, key]);

  return (
    <fieldset
      className={cx(
        "flex min-w-0 flex-col gap-3 transition-opacity",
        loading && list && "opacity-60",
      )}
      aria-busy={loading}
      data-testid={`options-${step}`}
    >
      <legend className="mb-1 text-h3 text-fg-primary">{legend}</legend>
      {failed ? (
        <p className="text-body text-fg-secondary">{t("unavailable")}</p>
      ) : !list ? (
        <p className="text-body text-fg-secondary" aria-live="polite">
          {t("loadingOptions")}
        </p>
      ) : !list.length && note ? (
        <p className="text-body text-fg-secondary" data-testid={`options-${step}-note`}>
          {text(note)}
        </p>
      ) : !list.length && !none ? (
        <p className="text-body text-fg-secondary">{t("noOptions")}</p>
      ) : (
        <>
          {choices && list && list.length > 1 ? (
            <div
              className="flex flex-wrap gap-2"
              ref={chipsRef}
              tabIndex={-1}
              role="group"
              aria-label={t(`${noun}Filters`)}
              data-testid={step === "recorder" ? "recorder-filters" : "camera-filters"}
            >
              {choices.mp.map((b) => (
                <button
                  key={b}
                  type="button"
                  aria-pressed={filters.mp === b}
                  onClick={() => setFilter({ mp: filters.mp === b ? null : b })}
                  className={filterChip(filters.mp === b)}
                >
                  {t(`camerasMp_${b}`)}
                </button>
              ))}
              {choices.channels.map((n) => (
                <button
                  key={n}
                  type="button"
                  aria-pressed={filters.channels === n}
                  onClick={() => setFilter({ channels: filters.channels === n ? null : n })}
                  className={filterChip(filters.channels === n)}
                >
                  {t("recordersChannels", { n: formatNumber(n) })}
                </button>
              ))}
              {choices.brands.map((b) => (
                <button
                  key={b}
                  type="button"
                  lang="en"
                  aria-pressed={filters.brand === b}
                  onClick={() => setFilter({ brand: filters.brand === b ? null : b })}
                  className={filterChip(filters.brand === b)}
                >
                  {b}
                </button>
              ))}
              {choices.night ? (
                <button
                  type="button"
                  aria-pressed={filters.night}
                  onClick={() => setFilter({ night: !filters.night })}
                  className={filterChip(filters.night)}
                >
                  {t("camerasNightOnly")}
                </button>
              ) : null}
            </div>
          ) : null}
          {cameras && !cameras.matching ? (
            <p className="text-body text-fg-secondary" data-testid="camera-no-match">
              {t(`${noun}NoMatch`)}{" "}
              <button
                type="button"
                onClick={() => {
                  setFilter(NO_CAMERA_FILTERS);
                  // This button goes away with the filters: keep focus on the chips.
                  chipsRef.current?.focus();
                }}
                className={cx("font-semibold text-brand-primary-text underline", focusRing)}
              >
                {t("camerasClearFilters")}
              </button>
            </p>
          ) : null}
          <ul className="flex flex-col gap-2">
            {none ? (
              <li>
                <label
                  className={cx(
                    "flex min-h-11 cursor-pointer items-center gap-3 rounded-card border p-4 text-body",
                    current === null
                      ? "border-brand-primary bg-brand-primary-soft"
                      : "border-line-default hover:border-brand-primary",
                    focusWithin,
                  )}
                >
                  <input
                    type="radio"
                    name={name}
                    checked={current === null}
                    onChange={() => onChoose(null)}
                    className="size-4 accent-brand-primary"
                  />
                  <span className="font-semibold text-fg-primary">{none}</span>
                </label>
              </li>
            ) : null}
            {shownList.map((o) => {
              const chosen = o.variant_id === current;
              const disk = disks?.find((d) => d.variant_id === o.variant_id);
              const reasonId = `${name}-${o.variant_id}-why`;
              const attrs = SHOWN_ATTRS.filter((k) => o.attributes[k] !== undefined);
              return (
                <li key={o.variant_id} data-option={o.variant_id} data-disabled={o.disabled}>
                  <label
                    className={cx(
                      "flex min-h-11 items-start gap-3 rounded-card border p-4 text-body",
                      o.disabled
                        ? "cursor-not-allowed border-line-default bg-surface-page"
                        : chosen
                          ? "cursor-pointer border-brand-primary bg-brand-primary-soft"
                          : "cursor-pointer border-line-default hover:border-brand-primary",
                      focusWithin,
                    )}
                  >
                    <input
                      type="radio"
                      name={name}
                      value={o.variant_id}
                      checked={chosen}
                      disabled={o.disabled}
                      aria-describedby={o.disabled && o.disabled_reason ? reasonId : undefined}
                      onChange={() => onChoose(o.variant_id)}
                      className="mt-1 size-4 shrink-0 accent-brand-primary"
                    />
                    <span className="flex min-w-0 flex-1 flex-col gap-1">
                      <span
                        lang="en"
                        className={cx(
                          "font-semibold",
                          o.disabled ? "text-fg-secondary" : "text-fg-primary",
                        )}
                      >
                        {o.title}
                      </span>
                      {attrs.length ? (
                        <span className="text-caption text-fg-secondary">
                          {attrs
                            .map((k) => t(`attr_${k}`, { value: String(o.attributes[k]) }))
                            .join(" · ")}
                        </span>
                      ) : null}
                      {disk ? (
                        <span className="text-caption text-fg-secondary">
                          {t("diskDays", { days: formatNumber(disk.days) })}
                          {disk.label === "recommended" ? (
                            <span className="font-semibold text-status-success-text">
                              {" "}
                              · {t("diskRecommended")}
                            </span>
                          ) : disk.label === "too_small" ? (
                            <span className="text-status-warning-text"> · {t("diskTooSmall")}</span>
                          ) : null}
                        </span>
                      ) : null}
                      {o.disabled && o.disabled_reason ? (
                        <span id={reasonId} className="text-caption text-status-danger-text">
                          {text(o.disabled_reason)}
                        </span>
                      ) : o.stock === "low" ? (
                        <span className="text-caption text-status-warning-text">
                          {t("stockLow")}
                        </span>
                      ) : null}
                      {/* Out of stock: it cannot be chosen, but the shopper can ask to be told
                        when it is back (the product page's Notify me form). */}
                      {o.disabled && o.stock === "out" ? (
                        <a
                          href={`${href(o.path, locale)}#notify`}
                          data-testid="notify-me"
                          className={cx(
                            "inline-flex min-h-11 w-fit items-center rounded-xs text-caption font-semibold text-brand-primary-text underline md:min-h-6",
                            "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring",
                          )}
                        >
                          {t("notifyMe")}
                          {/* The product it is for, named in English as everywhere (lang="en"). */}
                          <span lang="en" className="sr-only">
                            {" "}
                            {o.title}
                          </span>
                        </a>
                      ) : null}
                    </span>
                    {/* Price on request (the API sends null with the reason): no price, no difference. */}
                    {o.price === null ? null : (
                      <span className="flex shrink-0 flex-col items-end gap-0.5 tabular-nums">
                        <span className="font-semibold text-fg-primary">
                          {formatPrice(o.price)}
                        </span>
                        <span
                          className={cx(
                            "text-caption",
                            chosen ? "text-fg-muted" : "text-fg-secondary",
                          )}
                        >
                          {chosen
                            ? t("chosen")
                            : priceDifference(o.price_difference ?? 0, t("samePrice"))}
                        </span>
                      </span>
                    )}
                  </label>
                </li>
              );
            })}
          </ul>
          {cameras &&
          (all ? cameras.matching > CAMERAS_SHOWN : cameras.shown.length < cameras.matching) ? (
            <button
              type="button"
              onClick={() => setAll((a) => !a)}
              aria-expanded={all}
              data-testid={step === "recorder" ? "recorders-show-all" : "cameras-show-all"}
              className={cx(
                "min-h-11 self-start rounded-lg border border-line-default px-4 text-body font-semibold text-fg-primary hover:border-brand-primary",
                focusRing,
              )}
            >
              {all
                ? t("camerasShowFewer")
                : t(`${noun}ShowAll`, {
                    count: cameras.matching,
                    n: formatNumber(cameras.matching),
                  })}
            </button>
          ) : null}
        </>
      )}
    </fieldset>
  );
}
