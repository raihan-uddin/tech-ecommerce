"use client";

import {
  DEFAULT_BUILDER_SETTINGS,
  type BuildResult,
  type CameraPick,
  type CctvAnswers,
  type LineRole,
  type Mount,
  type Picks,
  type Place,
  type Priority,
  type SystemType,
} from "@technova/clients/builder";
import { cx, formatNumber, formatPrice } from "@technova/ui";
import {
  IconBolt,
  IconCheck,
  IconInfo,
  IconMinus,
  IconMonitor,
  IconPlug,
  IconPlus,
  IconRack,
  IconX,
} from "@technova/ui/icons";
import { CartThumb } from "../cart/CartThumb.tsx";
import { useTranslations } from "next-intl";
import { useId, useState, type ReactNode } from "react";
import {
  byMetre,
  CABLE_M_MAX,
  CABLE_M_MIN,
  CABLE_M_STEP,
  customerChecks,
  MAX_CONDUIT_M,
  PLACES,
  PLACE_RANGE,
  RECORDER_CHANNELS,
  togglePriority,
  STEPS,
  TARGET_DAYS,
  type BuilderState,
  type StepId,
} from "../../lib/builder/state.ts";
import { OptionList } from "./OptionList.tsx";
import { CheckRow, useText } from "./PackageSummary.tsx";

const focus =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";
const chip = (on: boolean) =>
  cx(
    "inline-flex min-h-11 items-center gap-2 rounded-lg border px-3 text-body font-semibold md:min-h-10",
    on
      ? "border-brand-primary bg-brand-primary text-brand-on-primary"
      : "border-line-default bg-surface-card text-fg-primary hover:border-brand-primary",
    focus,
  );

interface StepProps {
  state: BuilderState;
  result: BuildResult | null;
  setAnswers: (next: Partial<CctvAnswers>) => void;
  setPick: <K extends keyof Picks>(role: K, value: Picks[K] | undefined) => void;
}

/** The variant of a role in the package now, or null. */
const inPackage = (result: BuildResult | null, role: LineRole) =>
  result?.lines.find((l) => l.role === role)?.variant_id ?? null;

const one = (variant_id: string) => ({ variant_id, quantity: 1 });

/**
 * The cameras to choose from (Cameras step, P-02 "Recommended for you", #1344): one list per
 * group with cameras (indoor, outdoor), each with its own pick for that group's count; a group
 * not picked is the engine's. Out-of-stock ones are listed disabled with Notify me. A pick
 * changes the package, so the checks run again.
 */
export function CameraChoice({
  state,
  result,
  setPick,
}: Pick<StepProps, "state" | "result" | "setPick">) {
  const t = useTranslations("builder");
  const { cameras } = state.answers;
  const mounts = (["indoor", "outdoor"] as const).filter((m) => cameras[m] > 0);
  if (!mounts.length) return null;
  const picks = state.picks.cameras ?? [];
  // The customer's own pick for a group; an older pick of one model covers both groups.
  const picked = (m: Mount) =>
    picks.find((p) => p.mount === m)?.variant_id ??
    (picks.length === 1 && !picks[0]!.mount ? picks[0]!.variant_id : null);
  const lines = result?.lines.filter((l) => l.role === "camera") ?? [];
  const inPackageFor = (m: Mount) => {
    const own = lines.filter((l) => l.mount === m);
    if (own.length === 1) return own[0]!.variant_id;
    // One line with no group covers both (one model for every camera).
    return lines.length === 1 && !lines[0]!.mount ? lines[0]!.variant_id : null;
  };
  const choose = (m: Mount, variant_id: string) => {
    const other: Mount = m === "indoor" ? "outdoor" : "indoor";
    const keep = cameras[other] > 0 ? picked(other) : null;
    const next: CameraPick[] = [
      { variant_id, quantity: cameras[m], mount: m },
      ...(keep ? [{ variant_id: keep, quantity: cameras[other], mount: other }] : []),
    ];
    setPick(
      "cameras",
      next.sort((a, b) => Number(a.mount === "outdoor") - Number(b.mount === "outdoor")),
    );
  };
  return (
    <OptionList
      step="cameras"
      state={state}
      current={null}
      legend={t("camerasPick")}
      intro={t("camerasPickText")}
      onChoose={() => {}}
      groups={mounts.map((m) => ({
        mount: m,
        count: cameras[m],
        current: picked(m) ?? inPackageFor(m),
        onChoose: (id) => choose(m, id),
      }))}
    />
  );
}

const STEP2_CHIPS: readonly (
  { kind: "priority"; id: Priority } | { kind: "wish"; id: "colour_at_night" | "audio" }
)[] = [
  { kind: "priority", id: "budget" },
  { kind: "priority", id: "quality" },
  { kind: "wish", id: "colour_at_night" },
  { kind: "wish", id: "audio" },
  { kind: "priority", id: "brand_match" },
];

/**
 * "What matters most?" (Cameras step, P-02 / PM-01): one chip row combining priorities (ordered by tap,
 * first = most important) and camera wishes (colour at night, audio).
 */
export function PrioritiesField({ state, setAnswers }: Pick<StepProps, "state" | "setAnswers">) {
  const t = useTranslations("builder");
  const list = state.answers.priorities ?? [];
  return (
    <fieldset className="flex min-w-0 flex-col gap-2" data-testid="priorities">
      <legend className="mb-1 text-body font-semibold text-fg-primary">{t("mattersMost")}</legend>
      <p className="text-caption text-fg-secondary">{t("mattersMostText")}</p>
      <div className="flex flex-wrap gap-2">
        {STEP2_CHIPS.map((item) => {
          if (item.kind === "priority") {
            const p = item.id;
            const at = list.indexOf(p);
            return (
              <button
                key={p}
                type="button"
                aria-pressed={at >= 0}
                onClick={() => {
                  const next = togglePriority(list, p);
                  setAnswers({ priorities: next.length ? next : undefined });
                }}
                className={chip(at >= 0)}
              >
                {at >= 0 ? (
                  <span
                    aria-hidden
                    className="flex size-5 items-center justify-center rounded-full bg-surface-card text-caption text-brand-primary-text"
                  >
                    {at + 1}
                  </span>
                ) : null}
                {t(`priority_${p}`)}
                {at >= 0 ? <span className="sr-only"> ({t("rank", { n: at + 1 })})</span> : null}
              </button>
            );
          }
          const k = item.id;
          const on = state.answers[k] === true;
          return (
            <button
              key={k}
              type="button"
              aria-pressed={on}
              onClick={() => setAnswers({ [k]: on ? undefined : true })}
              className={chip(on)}
            >
              {on ? <IconCheck size={16} /> : null}
              {t(`wish_${k}`)}
            </button>
          );
        })}
      </div>
    </fieldset>
  );
}

const PLACE_SUB: Partial<
  Record<Place, "placeSub_home" | "placeSub_shop" | "placeSub_office" | "placeSub_factory">
> = {
  home: "placeSub_home",
  shop: "placeSub_shop",
  office: "placeSub_office",
  factory: "placeSub_factory",
};

/** A step 1 answer as a card with a line of explanation (P-02a): a title, then what it means. */
function ChoiceCard({
  on,
  title,
  text,
  onClick,
}: {
  on: boolean;
  title: string;
  text: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onClick}
      className={cx(
        "flex min-h-11 flex-col gap-0.5 rounded-card border p-4 text-start",
        on
          ? "border-brand-primary bg-brand-primary-soft text-fg-primary"
          : "border-line-default bg-surface-card text-fg-primary hover:border-brand-primary",
        focus,
      )}
    >
      <span className="flex items-center gap-3">
        <span
          aria-hidden
          className={cx(
            "inline-flex size-5 shrink-0 items-center justify-center rounded-full border-2",
            on ? "border-brand-primary" : "border-line-strong",
          )}
        >
          {on ? <span className="size-2.5 rounded-full bg-brand-primary" /> : null}
        </span>
        <span className={cx("text-body font-semibold", on && "text-brand-primary-text")}>
          {title}
        </span>
      </span>
      <span className="text-body-sm text-fg-secondary ps-8">{text}</span>
    </button>
  );
}

/**
 * Step 1 (P-02a 240:10707, Bangla 258:32859; issue 1335): place cards with subtitles,
 * "What do you already have?" (new system or own recorder with channel count), and
 * "Where is the site?" (inside / outside Dhaka, shown only while installation is priced by bands).
 */
export function PlaceStep({
  state,
  result,
  setAnswers,
}: Pick<StepProps, "state" | "result" | "setAnswers">) {
  const t = useTranslations("builder");
  const { answers } = state;
  const own = answers.has_recorder === true;
  const install = answers.installation ?? result?.answers.installation;
  const outsideDhaka = install?.outside_dhaka === true;
  const showSiteLocation = result?.installation.mode === "band";
  // Only the customer's own installation answers are kept (never the engine's defaults), plus
  // this one.
  const setOutsideDhaka = (outside: boolean) =>
    setAnswers({
      installation: {
        ...(answers.installation ?? { choice: "install" }),
        outside_dhaka: outside ? true : undefined,
      },
    });

  return (
    <div className="flex flex-col gap-5">
      <fieldset className="flex min-w-0 flex-col gap-3">
        <legend className="float-left mb-1 w-full text-h3 text-fg-primary">{t("q1")}</legend>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          {PLACES.map((p: Place) => {
            const sub = PLACE_SUB[p];
            return (
              <button
                key={p}
                type="button"
                aria-pressed={answers.place === p}
                onClick={() => setAnswers({ place: p })}
                className={cx(
                  "flex min-h-20 flex-col items-center justify-center gap-1 rounded-card border p-3 text-center",
                  answers.place === p
                    ? "border-brand-primary bg-brand-primary text-brand-on-primary"
                    : "border-line-default bg-surface-card text-fg-primary hover:border-brand-primary",
                  focus,
                )}
              >
                <span className="text-body font-semibold">{t(`place_${p}`)}</span>
                {sub ? <span className="text-caption opacity-85">{t(sub)}</span> : null}
                <span className="text-caption opacity-75">
                  {t("placeRange", { range: PLACE_RANGE[p] })}
                </span>
              </button>
            );
          })}
        </div>
      </fieldset>

      <fieldset className="flex min-w-0 flex-col gap-3" data-testid="already-have">
        <legend className="mb-1 text-h3 text-fg-primary">{t("alreadyHaveQuestion")}</legend>
        <p className="text-body-sm text-fg-secondary">{t("alreadyHaveHint")}</p>
        <div className="flex flex-col gap-3">
          <ChoiceCard
            on={!own}
            title={t("alreadyHaveNone")}
            text={t("alreadyHaveNoneText")}
            onClick={() => setAnswers({ has_recorder: undefined, recorder_channels: undefined })}
          />
          <ChoiceCard
            on={own}
            title={t("alreadyHaveRecorder")}
            text={t("alreadyHaveRecorderText")}
            onClick={() => setAnswers({ has_recorder: true })}
          />
        </div>
        {own ? (
          <fieldset className="flex min-w-0 flex-col gap-2" data-testid="own-channels">
            <legend className="mb-1 text-body font-semibold text-fg-primary">
              {t("ownChannels")}
            </legend>
            <div className="flex flex-wrap gap-2">
              {[...RECORDER_CHANNELS, null].map((ch) => {
                const on = (answers.recorder_channels ?? null) === ch;
                return (
                  <button
                    key={String(ch)}
                    type="button"
                    aria-pressed={on}
                    onClick={() => setAnswers({ recorder_channels: ch ?? undefined })}
                    className={chip(on)}
                  >
                    {ch === null ? t("notSure") : t("channelsChip", { n: formatNumber(ch) })}
                  </button>
                );
              })}
            </div>
            <p className="text-caption text-fg-secondary">{t("ownRecorderNote")}</p>
          </fieldset>
        ) : null}
      </fieldset>

      {showSiteLocation ? (
        <fieldset className="flex min-w-0 flex-col gap-2" data-testid="site-location">
          <legend className="mb-1 text-h3 text-fg-primary">{t("siteLocationQuestion")}</legend>
          <div className="grid gap-3 md:grid-cols-2">
            <ChoiceCard
              on={!outsideDhaka}
              title={t("siteInsideDhaka")}
              text={t("siteInsideText")}
              onClick={() => setOutsideDhaka(false)}
            />
            <ChoiceCard
              on={outsideDhaka}
              title={t("siteOutsideDhaka")}
              text={t("siteOutsideText")}
              onClick={() => setOutsideDhaka(true)}
            />
          </div>
        </fieldset>
      ) : null}
    </div>
  );
}

/** What each system card lists (P-02b): pros, then cons. */
const SYSTEM_POINTS = {
  analog: { pros: ["analogPro1", "analogPro2", "analogPro3"], cons: ["analogCon1", "analogCon2"] },
  ip: { pros: ["ipPro1", "ipPro2", "ipPro3"], cons: ["ipCon1", "ipCon2"] },
} as const;

/**
 * Step 2 System (P-02b, #1337): HD analog and IP as two comparison cards, the engine's
 * `suggested_system` tagged (it stays when the customer picks the other), and the hybrid note,
 * whose button chooses a hybrid recorder for cameras of both kinds.
 */
export function SystemStep({
  chosen,
  suggested,
  choose,
}: {
  chosen: SystemType | null;
  suggested: SystemType | null;
  choose: (system: SystemType) => void;
}) {
  const t = useTranslations("builder");
  const id = useId();
  return (
    <fieldset className="flex min-w-0 flex-col gap-3" data-testid="system-step">
      <legend className="float-left mb-1 w-full text-h3 text-fg-primary">
        {t("systemQuestion")}
      </legend>
      <p className="text-body text-fg-secondary">{t("systemIntro")}</p>
      <div className="grid gap-3 md:grid-cols-2">
        {(["analog", "ip"] as const).map((sys) => {
          const on = chosen === sys;
          return (
            // The whole card is the button's target (its ::after covers it); the lists stay
            // outside the button, which may hold phrasing content only.
            <div
              key={sys}
              data-system={sys}
              className={cx(
                "relative flex flex-col gap-2 rounded-card border p-4 text-body",
                on
                  ? "border-brand-primary bg-brand-primary-soft"
                  : "border-line-default bg-surface-card hover:border-brand-primary",
              )}
            >
              <button
                type="button"
                aria-pressed={on}
                aria-describedby={`${id}-${sys}-tags`}
                onClick={() => choose(sys)}
                className="flex min-h-11 items-center gap-3 rounded-card text-start outline-none after:absolute after:inset-0 after:rounded-card focus-visible:after:outline-2 focus-visible:after:outline-offset-2 focus-visible:after:outline-focus-ring"
              >
                <span
                  aria-hidden
                  className={cx(
                    "inline-flex size-5 shrink-0 items-center justify-center rounded-full border-2",
                    on ? "border-brand-primary" : "border-line-strong",
                  )}
                >
                  {on ? <span className="size-2.5 rounded-full bg-brand-primary" /> : null}
                </span>
                <span className="text-h3 text-fg-primary">{t(`systemCard_${sys}`)}</span>
              </button>
              <span id={`${id}-${sys}-tags`} className="flex flex-wrap items-center gap-2">
                {suggested === sys ? (
                  <span
                    data-testid="system-suggested"
                    className="rounded-xs bg-surface-card px-2 py-0.5 text-caption font-semibold text-status-success-text"
                  >
                    {t("systemSuggested")}
                  </span>
                ) : null}
                <span className="text-caption font-semibold text-status-success-text">
                  {t(`systemBestFor_${sys}`)}
                </span>
              </span>
              <ul className="flex flex-col gap-1.5">
                {SYSTEM_POINTS[sys].pros.map((k) => (
                  <li key={k} className="flex items-start gap-2 text-fg-primary">
                    <IconCheck
                      size={16}
                      className="mt-0.5 shrink-0 text-status-success-text"
                      aria-hidden
                    />
                    <span>{t(`system_${k}`)}</span>
                  </li>
                ))}
                {SYSTEM_POINTS[sys].cons.map((k) => (
                  <li key={k} className="flex items-start gap-2 text-fg-secondary">
                    <IconX size={16} className="mt-0.5 shrink-0" aria-hidden />
                    <span>
                      <span className="sr-only">{t("systemCon")} </span>
                      {t(`system_${k}`)}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          );
        })}
      </div>
      <div
        className={cx(
          "flex flex-wrap items-start gap-x-2 gap-y-1 rounded-card border p-3 text-body text-fg-secondary",
          chosen === "hybrid"
            ? "border-brand-primary bg-brand-primary-soft"
            : "border-line-default bg-surface-page",
        )}
      >
        <IconInfo size={16} className="mt-0.5 shrink-0" aria-hidden />
        <span className="min-w-0 flex-1 large-text:basis-2/3">{t("systemHybridNote")}</span>
        <button
          type="button"
          aria-pressed={chosen === "hybrid"}
          onClick={() => choose("hybrid")}
          className={cx(
            "inline-flex min-h-11 items-center gap-1 rounded-xs text-caption font-semibold text-brand-primary-text underline md:min-h-6",
            focus,
          )}
        >
          {chosen === "hybrid" ? <IconCheck size={14} aria-hidden /> : null}
          {t("systemHybridChoose")}
        </button>
      </div>
    </fieldset>
  );
}

/** Step 4 (P-02): recorder choices (own-recorder question moved to Step 1 in issue 1335). */
export function RecorderStep({
  state,
  result,
  setPick,
  go,
}: StepProps & { go: (step: number) => void }) {
  const t = useTranslations("builder");
  if (state.answers.has_recorder === true) {
    // Their own recorder is chosen on step 1: the note says so and takes them back there.
    return (
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-body text-fg-secondary">
        <span>{t("ownRecorderNote")}</span>
        <button
          type="button"
          onClick={() => go(1)}
          aria-label={t("changeWhat", { what: t("step_place") })}
          className={cx(
            "inline-flex min-h-11 items-center rounded-xs text-caption font-semibold text-brand-primary-text underline md:min-h-0",
            focus,
          )}
        >
          {t("change")}
        </button>
      </p>
    );
  }
  return (
    <OptionList
      step="recorder"
      state={state}
      current={state.picks.recorder?.variant_id ?? inPackage(result, "recorder")}
      legend={t("recorderQuestion")}
      intro={t("recorderIntro")}
      // The cameras the recorder takes, as the engine counted them (4G ones record elsewhere).
      // Without an estimate there is no count: the spare-channel line is left out, not guessed.
      recorded={result?.storage?.assumed.cameras}
      onChoose={(id) => setPick("recorder", id ? one(id) : undefined)}
    />
  );
}

/** One decimal at most, Latin digits on both locales (86.4 GB, 0.9 TB, 2.5 Mbps). */
const decimalFormat = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 1 });
const decimal = (n: number) => decimalFormat.format(n);

/** Step 5 (P-03): how many days, how it records, the estimate, and the hard disk. */
export function StorageStep({ state, result, setAnswers, setPick }: StepProps) {
  const t = useTranslations("builder");
  const recording = result?.answers.recording ?? state.answers.recording ?? "continuous";
  const days = result?.answers.target_days ?? state.answers.target_days ?? 30;
  const storage = result?.storage ?? null;
  const assumed = storage?.assumed;
  const diskId = state.picks.disk?.variant_id ?? inPackage(result, "disk");
  const diskLabel = storage?.disks.find((d) => d.variant_id === diskId)?.label;
  return (
    <div className="flex flex-col gap-5">
      {/* P-03 (#1339): days first, then the mode cards, then how the estimate is made. */}
      <fieldset className="flex min-w-0 flex-col gap-2">
        <legend className="mb-1 text-h3 text-fg-primary">{t("daysQuestion")}</legend>
        <p className="text-body text-fg-secondary">{t("daysIntro")}</p>
        <div className="flex flex-wrap gap-2">
          {TARGET_DAYS.map((d) => (
            <button
              key={d}
              type="button"
              aria-pressed={days === d}
              onClick={() => setAnswers({ target_days: d })}
              className={chip(days === d)}
            >
              {days === d ? <IconCheck size={16} /> : null}
              {t("daysChip", { days: formatNumber(d) })}
            </button>
          ))}
          {/* The shop's default (settings) may be a count with no chip: say it, press none. */}
          {!TARGET_DAYS.includes(days) ? (
            <span
              data-testid="days-custom"
              className="inline-flex min-h-11 items-center rounded-lg border border-dashed border-line-strong px-3 text-body text-fg-secondary md:min-h-10"
            >
              {t("daysCustom", { days: formatNumber(days) })}
            </span>
          ) : null}
        </div>
      </fieldset>
      <fieldset className="flex min-w-0 flex-col gap-2">
        <legend className="mb-1 text-body font-semibold text-fg-primary">
          {t("recordingQuestion")}
        </legend>
        <div className="grid gap-2 md:grid-cols-2">
          {(["continuous", "motion"] as const).map((mode) => (
            <button
              key={mode}
              type="button"
              aria-pressed={recording === mode}
              onClick={() => setAnswers({ recording: mode })}
              className={cx(
                "flex min-h-11 flex-col gap-0.5 rounded-card border p-3 text-start",
                recording === mode
                  ? "border-brand-primary bg-brand-primary-soft"
                  : "border-line-default bg-surface-card hover:border-brand-primary",
                focus,
              )}
            >
              <span className="text-body font-semibold text-fg-primary">
                {t(`recording_${mode}`)}
              </span>
              <span className="text-caption text-fg-secondary">
                {t(`recordingLine_${mode}`, {
                  x: formatNumber(assumed?.motion_multiplier ?? 3),
                })}
              </span>
            </button>
          ))}
        </div>
      </fieldset>
      {storage && assumed ? (
        <div
          data-testid="storage-calc"
          className="flex flex-col gap-1 rounded-card bg-surface-page p-4 text-body"
        >
          <span className="text-caption font-semibold text-fg-secondary">{t("calcTitle")}</span>
          <span className="font-semibold text-fg-primary">
            {assumed.resolution_mp !== null
              ? t(assumed.settings_bitrate ? "calcCameras" : "calcCamerasNoCodec", {
                  count: assumed.cameras,
                  n: formatNumber(assumed.cameras),
                  mp: decimal(assumed.resolution_mp),
                  mbps: decimal(assumed.bitrate_mbps),
                  gb: decimal(storage.gb_per_day),
                })
              : t(assumed.settings_bitrate ? "calcCamerasMixed" : "calcCamerasMixedNoCodec", {
                  count: assumed.cameras,
                  n: formatNumber(assumed.cameras),
                  mbps: decimal(assumed.bitrate_mbps),
                  gb: decimal(storage.gb_per_day),
                })}
          </span>
          <span className="font-semibold text-brand-primary-text">
            {t(`calcNeed_${recording}`, {
              days: formatNumber(storage.target_days),
              tb: decimal(storage.need_tb),
            })}
            {/* The verdict is the engine's label for the disk in the package (never a TB sum). */}
            {storage.disk_tb !== null && diskLabel
              ? ` → ${t(`calcDisk_${diskLabel}`, { tb: decimal(storage.disk_tb) })}`
              : null}
          </span>
        </div>
      ) : null}
      {state.answers.has_recorder ? (
        <p className="text-body text-fg-secondary">{t("ownRecorderNote")}</p>
      ) : (
        <OptionList
          step="disk"
          state={state}
          current={state.picks.disk?.variant_id ?? inPackage(result, "disk")}
          legend={t("diskQuestion")}
          onChoose={(id) => setPick("disk", id ? one(id) : undefined)}
          disks={result?.storage?.disks ?? []}
          targetDays={days}
        />
      )}
      <p className="text-caption text-fg-secondary">{t("estimateNote")}</p>
    </div>
  );
}

function Counter({
  label,
  value,
  min = 0,
  max,
  step = 1,
  unit,
  onChange,
  testId,
}: {
  label: string;
  value: number;
  min?: number;
  max: number;
  step?: number;
  unit?: string;
  onChange: (v: number) => void;
  testId: string;
}) {
  const t = useTranslations("builder");
  const btn = cx(
    "inline-flex size-11 items-center justify-center rounded-md border border-line-strong disabled:opacity-40 md:size-9",
    focus,
  );
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="text-body text-fg-primary">{label}</span>
      <span className="inline-flex items-center gap-2">
        <button
          type="button"
          aria-label={t("less", { what: label })}
          disabled={value <= min}
          onClick={() => onChange(Math.max(min, value - step))}
          className={btn}
        >
          <IconMinus size={16} />
        </button>
        <output
          data-testid={testId}
          className="min-w-10 text-center text-h3 whitespace-nowrap tabular-nums"
        >
          {unit ? `${formatNumber(value)} ${unit}` : formatNumber(value)}
        </output>
        <button
          type="button"
          aria-label={t("more", { what: label })}
          disabled={value >= max}
          onClick={() => onChange(Math.min(max, value + step))}
          className={btn}
        >
          <IconPlus size={16} />
        </button>
      </span>
    </div>
  );
}

const ROLE_ICONS: Partial<Record<LineRole, typeof IconPlug>> = {
  balun: IconPlug,
  power_adapter: IconBolt,
  cable: IconPlug,
  conduit: IconPlug,
  rack: IconRack,
  monitor: IconMonitor,
};

/** A part's icon tile when it has no photo (P-02d). Decorative: the title names the part. */
function RoleIcon({ role, onCard = true }: { role: LineRole; onCard?: boolean }) {
  const Icon = ROLE_ICONS[role] ?? IconPlug;
  return (
    <span
      aria-hidden
      className={cx(
        "flex size-13 shrink-0 items-center justify-center rounded-md text-brand-primary-text",
        // White on a chosen (tinted) card, tinted on a plain one (P-02d).
        onCard ? "bg-surface-card" : "bg-brand-primary-soft",
      )}
    >
      <Icon size={20} />
    </span>
  );
}

/** Step 6: PoE switch (IP), cable type (analog), the accessories the engine adds, installation. */
export function AccessoriesStep({ state, result, setAnswers, setPick }: StepProps) {
  const t = useTranslations("builder");
  const [editingCable, setEditingCable] = useState(false);
  const system = result?.answers.system ?? state.answers.system ?? "analog";
  const cameras = state.answers.cameras.indoor + state.answers.cameras.outdoor;
  const extras = (result?.lines ?? []).filter((l) =>
    (["balun", "power_adapter", "cable", "conduit"] as LineRole[]).includes(l.role),
  );
  const cableM =
    state.answers.cable_m_per_camera ??
    result?.answers.cable_m_per_camera ??
    DEFAULT_BUILDER_SETTINGS.cable_m[state.answers.place] ??
    30;
  const install = state.answers.installation ?? result?.answers.installation;
  const choice = install?.choice ?? "install";
  const setInstall = (next: Partial<NonNullable<CctvAnswers["installation"]>>) =>
    setAnswers({ installation: { ...(install ?? { choice: "install" }), ...next } });
  const cable = result?.answers.analog_cable ?? state.answers.analog_cable ?? "cat6";
  const shopInstalls = result?.installation.mode !== "off";
  // Priced over the phone: travel and height are part of that call, so they are not asked here.
  const byPhone = result?.installation.mode === "phone";
  const offers = result?.addon_offers ?? [];
  const addons = state.answers.addons ?? [];
  // "≈ 25 m per camera for this place · change length" (P-02d, #1340): inside the cable card
  // when the package has one, else under the list. The stepper it opens sits under the list.
  // Two cable lines (hybrid: Cat6 for IP, coax for analog) share one length: the first card has it.
  const firstCable = extras.find((l) => l.role === "cable");
  const hasCableCard = !!firstCable;
  const cableLine =
    cameras > 0 ? (
      <span
        data-testid="cable-length-line"
        className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-caption text-fg-secondary"
      >
        <span data-testid="cable-length-text">
          {t("cablePerCamera", { m: formatNumber(cableM) })}
        </span>
        <span aria-hidden>·</span>
        <button
          type="button"
          aria-expanded={editingCable}
          aria-controls={editingCable ? "cable-length-stepper" : undefined}
          onClick={() => setEditingCable((v) => !v)}
          className={cx(
            "inline-flex min-h-11 items-center rounded-xs font-semibold text-brand-primary-text underline md:min-h-0",
            focus,
          )}
        >
          {editingCable ? t("close") : t("changeCableLength")}
        </button>
      </span>
    ) : null;

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-1">
        <h2 className="text-h2 text-fg-primary">{t("accessoriesTitle")}</h2>
        {cameras > 0 ? (
          <p className="text-body text-fg-secondary" data-testid="accessories-intro">
            {t("accessoriesIntro", {
              count: cameras,
              n: formatNumber(cameras),
              system: t(`systemShort_${system}`),
            })}
          </p>
        ) : null}
      </div>
      {system !== "analog" ? (
        <OptionList
          step="poe_switch"
          state={state}
          current={
            state.picks.poe_switch === null
              ? null
              : (state.picks.poe_switch?.variant_id ?? inPackage(result, "poe_switch"))
          }
          legend={t("poeQuestion")}
          none={t("poeNone")}
          onChoose={(id) => setPick("poe_switch", id ? one(id) : null)}
        />
      ) : null}
      {system !== "ip" ? (
        <fieldset className="flex min-w-0 flex-col gap-2">
          <legend className="mb-1 text-h3 text-fg-primary">{t("cableQuestion")}</legend>
          <div className="flex flex-wrap gap-2">
            {(["cat6", "coax"] as const).map((c) => (
              <button
                key={c}
                type="button"
                aria-pressed={cable === c}
                onClick={() => setAnswers({ analog_cable: c })}
                className={chip(cable === c)}
              >
                {t(`cable_${c}`)}
              </button>
            ))}
          </div>
        </fieldset>
      ) : null}
      <section aria-labelledby="extras-title" className="flex flex-col gap-2">
        <h3 id="extras-title" className="text-h3 text-fg-primary">
          {t("extrasTitle")}
        </h3>
        {extras.length ? (
          <ul className="flex flex-col gap-2" data-testid="step-lines">
            {extras.map((l) => (
              // P-02d (#1341): a card per part with its photo (or the role's icon) and a tag.
              <li
                key={`${l.role}-${l.variant_id}`}
                data-role={l.role}
                className="flex items-center gap-3 rounded-card border border-brand-primary bg-brand-primary-soft p-3 text-body"
              >
                {l.thumbnail ? (
                  <CartThumb src={l.thumbnail} size={52} card />
                ) : (
                  <RoleIcon role={l.role} />
                )}
                <span className="flex min-w-0 flex-1 flex-col gap-1">
                  {byMetre(l.role) ? (
                    <span>
                      <span lang="en">{l.title}</span> ·{" "}
                      {t("metres", { n: formatNumber(l.quantity) })}
                    </span>
                  ) : (
                    <span lang="en">
                      {formatNumber(l.quantity)} × {l.title}
                    </span>
                  )}
                  {/* P-02d (#1340): the length per camera and its change link sit in the cable card. */}
                  {l === firstCable ? cableLine : null}
                  <span className="w-fit rounded-xs bg-status-success-soft px-2 py-0.5 text-caption font-semibold text-status-success-text">
                    {t("autoAdded")}
                  </span>
                </span>
                <span className="font-semibold tabular-nums">{formatPrice(l.total)}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-body text-fg-secondary">{t("nothingNeeded")}</p>
        )}
        {cameras > 0 ? (
          <div className="flex flex-col gap-2" data-testid="cable-length">
            {/* Without a cable card (no cable line in the package) the line stays here. */}
            {hasCableCard ? null : cableLine}
            {editingCable ? (
              <div
                id="cable-length-stepper"
                className="rounded-card border border-line-default bg-surface-card p-3"
              >
                <Counter
                  label={t("cableLengthLabel")}
                  value={cableM}
                  min={CABLE_M_MIN}
                  max={CABLE_M_MAX}
                  step={CABLE_M_STEP}
                  unit={t("metresUnit")}
                  onChange={(v) => setAnswers({ cable_m_per_camera: v })}
                  testId="count-cable-m"
                />
              </div>
            ) : null}
          </div>
        ) : null}
      </section>
      {offers.length ? (
        // Optional add-ons (#1341, P-02d): only what the shop offers; never added unasked.
        <fieldset className="flex min-w-0 flex-col gap-2" data-testid="addons">
          <legend className="mb-1 text-h3 text-fg-primary">{t("addonsTitle")}</legend>
          {offers.map((o) => {
            const on = addons.includes(o.id);
            const off = !o.in_stock && !on;
            return (
              <label
                key={o.id}
                data-addon={o.id}
                className={cx(
                  "flex min-h-11 items-center gap-3 rounded-card border p-3 text-body large-text:flex-wrap",
                  off
                    ? "cursor-not-allowed border-line-default bg-surface-page"
                    : on
                      ? "cursor-pointer border-brand-primary bg-brand-primary-soft"
                      : "cursor-pointer border-line-default hover:border-brand-primary",
                  "has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-focus-ring",
                )}
              >
                <input
                  type="checkbox"
                  checked={on}
                  disabled={off}
                  onChange={() =>
                    setAnswers({
                      addons: on ? addons.filter((x) => x !== o.id) : [...addons, o.id],
                    })
                  }
                  className="size-4 shrink-0 accent-brand-primary"
                />
                <RoleIcon role={o.id} onCard={on} />
                <span className="flex min-w-0 flex-1 flex-col gap-0.5 large-text:basis-2/3">
                  <span lang="en" className="font-semibold text-fg-primary">
                    {o.title}
                  </span>
                  <span className="text-caption text-fg-secondary">{t(`addon_${o.id}`)}</span>
                  {!o.in_stock ? (
                    <span className="text-caption text-status-danger-text">{t("addonOut")}</span>
                  ) : null}
                </span>
                {o.price !== null ? (
                  <span className="font-semibold tabular-nums">{formatPrice(o.price)}</span>
                ) : null}
              </label>
            );
          })}
        </fieldset>
      ) : null}
      {shopInstalls ? (
        <fieldset className="flex min-w-0 flex-col gap-3" data-testid="installation">
          <legend className="mb-1 text-h3 text-fg-primary">{t("installQuestion")}</legend>
          <div className="flex flex-wrap gap-2">
            {(["install", "self"] as const).map((c) => (
              <button
                key={c}
                type="button"
                aria-pressed={choice === c}
                onClick={() => setInstall({ choice: c })}
                className={chip(choice === c)}
              >
                {t(c === "install" ? "installYes" : "installSelf")}
              </button>
            ))}
          </div>
          {choice === "install" ? (
            <div className="flex flex-col gap-3 rounded-card border border-line-default p-4">
              {byPhone ? (
                <p className="text-body text-fg-secondary" data-testid="installation-phone-note">
                  {t("installationPhone")}
                </p>
              ) : (
                <Counter
                  label={t("above15ft")}
                  value={install?.cameras_above_15ft ?? 0}
                  max={cameras}
                  onChange={(v) => setInstall({ cameras_above_15ft: v })}
                  testId="count-above"
                />
              )}
              <Counter
                label={t("conduitM")}
                value={install?.conduit_m ?? 0}
                max={MAX_CONDUIT_M}
                step={5}
                onChange={(v) => setInstall({ conduit_m: v })}
                testId="count-conduit"
              />
            </div>
          ) : null}
        </fieldset>
      ) : null}
    </div>
  );
}

/** Review table groups (P-04): which roles they hold and the step their Change link opens. */
const GROUPS: readonly {
  id: "cameras" | "recording" | "cabling";
  roles: readonly LineRole[];
  step: StepId;
}[] = [
  { id: "cameras", roles: ["camera"], step: "cameras" },
  { id: "recording", roles: ["recorder", "disk"], step: "recorder" },
  {
    id: "cabling",
    roles: ["poe_switch", "balun", "power_adapter", "cable", "conduit", "rack", "monitor"],
    step: "accessories",
  },
];

/**
 * Step 7, Review (P-04 226:7790, issue 595): the checks summary, the package grouped (Cameras,
 * Recording, Cabling & power, Service) with Change links back to their step (answers kept),
 * what happens after the order, the totals (delivery at checkout) and the actions. The quotation
 * box (number, prepared for, BIN/VAT, PDF) waits for the PDF quote (#592).
 */
export function ReviewStep({
  result,
  go,
  actions,
  installAsk,
}: {
  result: BuildResult;
  go: (step: number) => void;
  /** While installation is priced over the phone: the customer's way to ask (issue 610). */
  installAsk?: ReactNode;
  /** Add all to cart, Book a site survey first, WhatsApp. */
  actions: ReactNode;
}) {
  const recorder = result.lines.some((l) => l.role === "recorder");
  const t = useTranslations("builder");
  const text = useText();
  const checks = customerChecks(result.checks);
  const open = checks.filter((c) => c.level !== "ok");
  // Only these stop the order; the others are worth a look (issue 2106).
  const blocks = open.filter((c) => c.level === "block");
  const stepNo = (s: StepId) => STEPS.indexOf(s) + 1;
  const change = (s: StepId, what: string) => (
    <button
      type="button"
      onClick={() => go(stepNo(s))}
      aria-label={t("changeWhat", { what })}
      className={cx(
        "rounded-xs text-caption font-semibold text-brand-primary-text underline",
        focus,
      )}
    >
      {t("change")}
    </button>
  );
  const { installation, totals } = result;

  return (
    <div className="flex flex-col gap-5" data-testid="review">
      <h2 className="text-h2 text-fg-primary">{t("reviewTitle")}</h2>
      <p
        data-testid="review-checks"
        className={cx(
          "flex items-center gap-2 rounded-card p-3 text-body font-semibold",
          open.length
            ? "bg-status-warning-soft text-fg-primary"
            : "bg-status-success-soft text-fg-primary",
        )}
      >
        {open.length ? null : <IconCheck size={16} className="text-status-success-text" />}
        {blocks.length
          ? t("checksOpen", { count: blocks.length, n: formatNumber(blocks.length) })
          : open.length
            ? t("checksToCheck", { count: open.length, n: formatNumber(open.length) })
            : t("checksPassed", { n: formatNumber(checks.length) })}
      </p>
      {/* Named here where the sidebar, which lists them, is not on screen (below lg). */}
      {open.length ? (
        <ul data-testid="review-open-checks" className="flex flex-col gap-1.5 lg:hidden">
          {open.map((c, i) => (
            <CheckRow key={`${c.id}-${i}`} check={c} />
          ))}
        </ul>
      ) : null}

      {GROUPS.map((g) => {
        const lines = result.lines.filter((l) => g.roles.includes(l.role));
        if (!lines.length) return null;
        const title = t(`group_${g.id}`);
        return (
          <section key={g.id} aria-labelledby={`group-${g.id}`} data-group={g.id}>
            <div className="mb-2 flex items-center justify-between gap-3">
              <h3 id={`group-${g.id}`} className="text-h3 text-fg-primary">
                {title}
              </h3>
              {change(g.step, title)}
            </div>
            <table className="w-full text-body">
              <thead className="sr-only">
                <tr>
                  <th scope="col">{t("colItem")}</th>
                  <th scope="col">{t("colQty")}</th>
                  <th scope="col">{t("colTotal")}</th>
                </tr>
              </thead>
              <tbody>
                {lines.map((l) => (
                  <tr
                    key={`${l.role}-${l.variant_id}`}
                    className="border-t border-line-default large-text:flex large-text:flex-wrap large-text:justify-between"
                  >
                    <td className="py-2 pe-3 large-text:basis-full large-text:pb-0" lang="en">
                      {l.title}
                      {l.auto ? <span className="text-fg-muted"> · {t("auto")}</span> : null}
                    </td>
                    <td className="py-2 pe-3 text-end whitespace-nowrap tabular-nums">
                      {byMetre(l.role)
                        ? t("metres", { n: formatNumber(l.quantity) })
                        : formatNumber(l.quantity)}{" "}
                      × {formatPrice(l.unit_price)}
                    </td>
                    <td className="py-2 text-end font-semibold whitespace-nowrap tabular-nums">
                      {formatPrice(l.total)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        );
      })}

      <section aria-labelledby="group-service" data-group="service">
        <div className="mb-2 flex items-center justify-between gap-3">
          <h3 id="group-service" className="text-h3 text-fg-primary">
            {t("group_service")}
          </h3>
          {change("accessories", t("group_service"))}
        </div>
        <p className="border-t border-line-default py-2 text-body text-fg-primary">
          {installation.mode === "band" && installation.amount !== null
            ? `${t("installationBand")}: ${formatPrice(installation.amount)}`
            : installation.mode === "survey"
              ? t(result.survey.mode === "off" ? "installationQuoted" : "installationSurvey")
              : installation.mode === "phone"
                ? t("installationPhone")
                : installation.mode === "self"
                  ? t("installationSelf")
                  : t("installationOff")}
        </p>
        {installation.mode === "phone" && installAsk ? (
          <div className="pb-2">{installAsk}</div>
        ) : null}
        {installation.quoted_separately.map((q) => (
          <p key={q.en} className="text-caption text-fg-secondary">
            {text(q)}
          </p>
        ))}
      </section>

      <section aria-labelledby="after-order" className="flex flex-col gap-2">
        <h3 id="after-order" className="text-h3 text-fg-primary">
          {t("afterTitle")}
        </h3>
        <ol className="flex flex-col gap-2">
          {(
            [
              "after1",
              "after2",
              // No recorder (only 4G cameras, issue 1350): no recorder or disk to set up, and
              // recordings are watched on the phone.
              recorder ? "after3" : "after3Phone",
              recorder ? "after4" : "after4Phone",
            ] as const
          ).map((k, i) => (
            <li key={k} className="flex gap-3 text-body text-fg-secondary">
              <span
                aria-hidden
                className="flex size-6 shrink-0 items-center justify-center rounded-full bg-brand-primary-soft text-caption font-semibold text-brand-primary-text"
              >
                {i + 1}
              </span>
              {t(k)}
            </li>
          ))}
        </ol>
      </section>

      <dl className="flex flex-col gap-1.5 border-t border-line-default pt-3 text-body">
        <div className="flex justify-between gap-3">
          <dt className="text-fg-secondary">{t("partsSubtotal")}</dt>
          <dd className="font-semibold tabular-nums">{formatPrice(totals.items)}</dd>
        </div>
        <div className="flex justify-between gap-3">
          <dt className="text-fg-secondary">{t("installation")}</dt>
          <dd className="font-semibold tabular-nums">
            {totals.installation !== null && installation.mode === "band"
              ? formatPrice(totals.installation)
              : installation.mode === "phone"
                ? t("installationPhoneShort")
                : "—"}
          </dd>
        </div>
        <div className="flex justify-between gap-3">
          <dt className="text-fg-secondary">{t("delivery")}</dt>
          <dd className="text-fg-secondary">{t("deliveryAtCheckout")}</dd>
        </div>
        <div className="flex items-baseline justify-between gap-3 pt-1">
          <dt className="text-h3 text-fg-primary">{t("total")}</dt>
          <dd data-testid="review-total" className="text-h2 text-fg-primary tabular-nums">
            {formatPrice(totals.total)}
          </dd>
        </div>
      </dl>
      <div className="flex flex-col gap-2">{actions}</div>
      <p className="text-caption text-fg-muted">{text(result.quote.note)}</p>
    </div>
  );
}
