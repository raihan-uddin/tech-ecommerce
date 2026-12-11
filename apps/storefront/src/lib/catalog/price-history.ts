/** GET /store/products/:id/price-history (backend, issue 905): recorded price changes only. */
export interface PriceHistoryRecord {
  variant_id: string;
  /** Oldest first; the first may be older than 180 days (the price the window opens with). */
  points: { at: string; amount: number }[];
}

export const RANGES = [30, 90, 180] as const;
export type Range = (typeof RANGES)[number];

const DAY_MS = 86_400_000;

/**
 * A chart needs at least two recorded prices: one point is just today's price, and a line drawn
 * from it would claim a history that was never recorded.
 */
export function enoughHistory(points: PriceHistoryRecord["points"]): boolean {
  return points.length >= 2;
}

export interface HistoryChart {
  from: number;
  to: number;
  /** A step line in a 100 × 100 box (y grows downwards): a price holds until it changes. */
  path: string;
  /** Four y-axis amounts, highest first, evenly spaced. */
  ticks: number[];
  /** The lowest price of the period, where it began. */
  lowest: { x: number; y: number; amount: number; at: number };
  /** Today's end of the line. */
  end: { y: number; amount: number };
}

/** The smallest of 1, 2, 5 × 10^n that is at least `x`. */
function niceStep(x: number): number {
  const power = 10 ** Math.floor(Math.log10(Math.max(x, 1)));
  return [1, 2, 5, 10].map((m) => m * power).find((s) => s >= x)!;
}

/**
 * The chart of the last `days` days, or null when no price is known in them. The line starts
 * with the price that applied when the period began, or at the first recorded price when the
 * history is younger than the period, and runs to `now` at the last price.
 */
export function historyChart(
  points: PriceHistoryRecord["points"],
  days: Range,
  now: number,
): HistoryChart | null {
  const from = now - days * DAY_MS;
  const all = points.map((p) => ({ at: new Date(p.at).getTime(), amount: p.amount }));
  const opening = all.findLast((p) => p.at <= from);
  const series = [
    ...(opening ? [{ at: from, amount: opening.amount }] : []),
    ...all.filter((p) => p.at > from && p.at <= now),
  ];
  if (!series.length) return null;

  const amounts = series.map((p) => p.amount);
  const lo = Math.min(...amounts);
  const hi = Math.max(...amounts);
  let step = niceStep((hi - lo) / 3 || lo / 100);
  let base = Math.floor(lo / step) * step;
  while (base + 3 * step < hi) {
    step = niceStep(step + 1);
    base = Math.floor(lo / step) * step;
  }
  const top = base + 3 * step;
  const x = (at: number) => Math.round(((at - from) / (now - from)) * 10000) / 100;
  const y = (amount: number) => Math.round(((top - amount) / (top - base)) * 10000) / 100;

  const [first, ...rest] = series;
  const path =
    `M${x(first!.at)} ${y(first!.amount)}` +
    rest.map((p) => `H${x(p.at)}V${y(p.amount)}`).join("") +
    "H100";
  const lowest = series.find((p) => p.amount === lo)!;
  const last = series.at(-1)!;
  return {
    from,
    to: now,
    path,
    ticks: [top, top - step, top - 2 * step, base],
    lowest: { x: x(lowest.at), y: y(lo), amount: lo, at: lowest.at },
    end: { y: y(last.amount), amount: last.amount },
  };
}

/** Axis label: "2.9k" when the steps are hundreds or more, else the whole number. */
export function tickLabel(amount: number, ticks: readonly number[]): string {
  const step = ticks[0]! - ticks[1]!;
  return step >= 100 && amount >= 1000 ? `${(amount / 1000).toFixed(1)}k` : String(amount);
}
