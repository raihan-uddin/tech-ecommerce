import { z } from "@medusajs/framework/zod";

/**
 * Builder insights (issue 569): what the anonymous counter may count, and the funnel worked out
 * from it. The storefront sends the same keys (apps/storefront src/lib/builder/metrics.ts).
 */

/** The CCTV builder has seven steps; step 1 is where a build starts, step 7 is Review. */
export const BUILDER_STEPS = 7;

/** Every key the counter accepts, per builder. Anything else is ignored. */
export const METRIC_EVENTS = {
  cctv: ["start", "step_2", "step_3", "step_4", "step_5", "step_6", "step_7", "quote_pdf"],
  quick_quote: ["start", "complete"],
} as const;

export const MetricBody = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("cctv"), event: z.enum(METRIC_EVENTS.cctv) }),
  z.strictObject({ kind: z.literal("quick_quote"), event: z.enum(METRIC_EVENTS.quick_quote) }),
]);

export type FunnelStep = {
  step: number;
  /** Page views that got this far. */
  reached: number;
  /** Share of the step before that got here (0 to 1); null for step 1 or when nobody was before. */
  from_previous: number | null;
  /** How many got here and not to the next step (never below 0; 0 for the last step). */
  lost: number;
};

/**
 * The funnel from "reached" counts in step order (index 0 = builds started). The drop-off step is
 * the one that lost the most page views before the next step, the earliest on a tie, or null when
 * no step lost any. A later step can count more than an earlier one (a shared link opens on a
 * later step): that is a loss of 0 and a share of 1, never a negative loss or more than 100%.
 */
export function funnel(reached: number[]): { steps: FunnelStep[]; drop_off_step: number | null } {
  const n = reached.map((x) => (Number.isFinite(x) && x > 0 ? Math.trunc(x) : 0));
  const steps = n.map((count, i) => {
    const before = i > 0 ? n[i - 1]! : 0;
    const next = n[i + 1];
    return {
      step: i + 1,
      reached: count,
      from_previous: before > 0 ? Math.min(1, count / before) : null,
      lost: next === undefined ? 0 : Math.max(0, count - next),
    };
  });
  const worst = steps.reduce<FunnelStep | null>((w, s) => (s.lost > (w?.lost ?? 0) ? s : w), null);
  return { steps, drop_off_step: worst?.step ?? null };
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 86_400_000;
/** The longest range the panel may ask for. */
export const MAX_RANGE_DAYS = 366;
export const DEFAULT_RANGE_DAYS = 30;

const parseDay = (s: string): number | null => {
  if (!DAY.test(s)) return null;
  const t = Date.parse(`${s}T00:00:00Z`);
  return Number.isNaN(t) || new Date(t).toISOString().slice(0, 10) !== s ? null : t;
};

/**
 * The days (Asia/Dhaka, both included) the panel reads: `to` defaults to today and `from` to 30
 * days ending on `to`. Null when a day is not a real date, `from` is after `to`, or the range is
 * longer than a year. `start` and `end` are the instants that bound those Dhaka days (UTC+6, no
 * daylight saving), for rows counted by `created_at`.
 */
export function insightsRange(
  from: string | undefined,
  to: string | undefined,
  today: string,
): { from: string; to: string; start: Date; end: Date } | null {
  const last = parseDay(to ?? today);
  if (last === null) return null;
  const first = from === undefined ? last - (DEFAULT_RANGE_DAYS - 1) * DAY_MS : parseDay(from);
  if (first === null || first > last || (last - first) / DAY_MS >= MAX_RANGE_DAYS) return null;
  const day = (t: number) => new Date(t).toISOString().slice(0, 10);
  return {
    from: day(first),
    to: day(last),
    start: new Date(`${day(first)}T00:00:00+06:00`),
    end: new Date(`${day(last + DAY_MS)}T00:00:00+06:00`),
  };
}
