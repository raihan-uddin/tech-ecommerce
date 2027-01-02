/**
 * Insights, the sales report (issue 452, first slice of #446). Every figure comes from
 * GET /admin/insights/sales (`reports.view`, Owner, Manager and Accounts); this file only picks the
 * period, says how a figure changed against the period before, and writes what is shown as CSV.
 */

export const STATUSES = [
  "new",
  "paid",
  "packed",
  "shipped",
  "delivered",
  "returns",
  "cancelled",
] as const;
export type Status = (typeof STATUSES)[number];

export type SalesTotals = { orders: number; revenue: number; average: number };
export type TopRow = { id: string | null; name: string | null; units: number; revenue: number };
export type SalesReport = {
  from: string;
  to: string;
  previous: { from: string; to: string };
  current: SalesTotals;
  before: SalesTotals;
  by_status: Record<Status, number>;
  top_products: TopRow[];
  top_brands: TopRow[];
};

/** Periods offered; `custom` is any other from–to. Days count back from today, today included. */
export const PERIODS = ["7", "30", "90", "365", "month", "last_month", "custom"] as const;
export type Period = (typeof PERIODS)[number];
/** The server's default when no dates are sent. */
export const DEFAULT_PERIOD: Period = "30";
export const MAX_DAYS = 366;

export type Range = { from: string; to: string };

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 24 * 60 * 60 * 1000;
const shift = (day: string, days: number) =>
  new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);

/** Today's date in Dhaka (the shop's day, whatever the browser's time zone). */
export const dhakaToday = (now: Date) =>
  new Date(now.getTime() + 6 * 60 * 60 * 1000).toISOString().slice(0, 10);

/** The dates of a period that is not `custom`. */
export function periodRange(period: Exclude<Period, "custom">, now = new Date()): Range {
  const today = dhakaToday(now);
  if (period === "month") return { from: `${today.slice(0, 8)}01`, to: today };
  if (period === "last_month") {
    const to = shift(`${today.slice(0, 8)}01`, -1);
    return { from: `${to.slice(0, 8)}01`, to };
  }
  return { from: shift(today, -(Number(period) - 1)), to: today };
}

/** The period these dates are, or `custom`. */
export function periodOf(range: Range, now = new Date()): Period {
  const named = PERIODS.filter((p): p is Exclude<Period, "custom"> => p !== "custom");
  return (
    named.find((p) => {
      const r = periodRange(p, now);
      return r.from === range.from && r.to === range.to;
    }) ?? "custom"
  );
}

/** Dates from the address; none (or a bad pair) = the server's default period. */
export function parseRange(search: URLSearchParams): Range | null {
  const from = search.get("from") ?? "";
  const to = search.get("to") ?? "";
  return DAY.test(from) && DAY.test(to) && from <= to ? { from, to } : null;
}

/** Days in a range, both ends included. */
export const daysIn = (r: Range) =>
  Math.round((Date.parse(r.to) - Date.parse(r.from)) / DAY_MS) + 1;

export function reportPath(range: Range | null): `/admin/${string}` {
  if (!range) return "/admin/insights/sales";
  return `/admin/insights/sales?${new URLSearchParams({ from: range.from, to: range.to })}`;
}

/** Change against the period before, in whole percent; null when there was nothing before. */
export function change(now: number, before: number): number | null {
  if (!before) return null;
  return Math.round(((now - before) / before) * 100);
}

/** Starts with a character a spreadsheet would run as a formula (as the order queue's CSV). */
const FORMULA = /^[=+\-@\t\r]/;
function cell(value: string | number | null): string {
  const raw = value === null ? "" : String(value);
  const v = typeof value === "string" && FORMULA.test(raw) ? `'${raw}` : raw;
  return /[",\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

/**
 * What the screen shows, as CSV: one section per card, amounts in taka as the server sent them.
 * `labels` are the screen's words, so the file reads like the page.
 */
export function reportCsv(
  r: SalesReport,
  labels: {
    section: string;
    period: string;
    before: string;
    from: string;
    to: string;
    orders: string;
    revenue: string;
    average: string;
    status: string;
    statuses: Record<Status, string>;
    products: string;
    brands: string;
    units: string;
    noBrand: string;
    noName: string;
  },
): string {
  const rows: (string | number | null)[][] = [
    [labels.section, labels.period, labels.before],
    [labels.from, r.from, r.previous.from],
    [labels.to, r.to, r.previous.to],
    [labels.orders, r.current.orders, r.before.orders],
    [labels.revenue, r.current.revenue, r.before.revenue],
    [labels.average, r.current.average, r.before.average],
    [],
    [labels.status, labels.orders],
    ...STATUSES.map((s) => [labels.statuses[s], r.by_status[s] ?? 0]),
    [],
    [labels.products, labels.units, labels.revenue],
    ...r.top_products.map((p) => [p.name ?? labels.noName, p.units, p.revenue]),
    [],
    [labels.brands, labels.units, labels.revenue],
    ...r.top_brands.map((b) => [b.name ?? labels.noBrand, b.units, b.revenue]),
  ];
  return `${rows.map((row) => row.map(cell).join(",")).join("\r\n")}\r\n`;
}
