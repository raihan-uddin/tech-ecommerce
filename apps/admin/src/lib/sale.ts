/**
 * "Put on sale" on the product screen (issue 2390): what the Sale card reads and the plain checks
 * it makes before sending. The server decides the rest (apps/backend/src/lib/variant-sale.ts):
 * the price below what customers pay, the dates, the margin rule, the rights and the audit log.
 */

export type SaleState = "current" | "upcoming" | "ended" | "cancelled";

export type OwnSale = {
  price_list_id: string;
  state: SaleState;
  starts_at: string | null;
  ends_at: string | null;
  amount: number | null;
  percent: number | null;
  flash: { quantity: number | null; sold_out: boolean } | null;
};

export type OtherSale = Omit<OwnSale, "flash"> & { title: string };

/** GET /admin/variants/:id/sale. `margin` only with `cost.view`. */
export type Sale = {
  variant_id: string;
  /** What customers pay without a sale. */
  paid_amount: number | null;
  call_for_price: boolean;
  /** The variant's own sales, newest first. */
  sales: OwnSale[];
  /** Other public sale lists with a price for it (campaigns), read only. */
  other_sales: OtherSale[];
  margin?: {
    cost_amount: number | null;
    min_margin_pct: number;
    lowest_allowed_amount: number | null;
  };
};

export type SaleAnswer = { sale: Sale; warning?: string };

export const salePath = (variant: string) => `/admin/variants/${variant}/sale` as const;

/** The server's limits (SetSaleBody). */
export const MAX_SALE_PERCENT = 90;
export const MAX_DEAL_QUANTITY = 1_000_000;

/** The sale the card changes: the current or upcoming own one. */
export const openSale = (s: Sale) =>
  s.sales.find((x) => x.state === "current" || x.state === "upcoming") ?? null;

/**
 * The sale customers get now: the lowest current price among the variant's own sale and the
 * campaigns (the cart charges the lowest), or null.
 */
export function saleNow(s: Sale): (OwnSale | OtherSale) | null {
  const live = [...s.sales, ...s.other_sales].filter(
    (x) => x.state === "current" && x.amount !== null,
  );
  return live.sort((a, b) => a.amount! - b.amount!)[0] ?? null;
}

/** Whole taka off a percentage, as the server works it out (`saleAmount`). */
export const amountFromPercent = (paid: number, percent: number) =>
  Math.round((paid * (100 - percent)) / 100);

/** The share off, to one decimal, as the server answers it. */
export const percentFromAmount = (paid: number, amount: number) =>
  Math.round(((paid - amount) / paid) * 1000) / 10;

/** Whole percent typed by staff, 1–90; null for empty, "invalid" for anything else. */
export function parsePercent(text: string): number | null | "invalid" {
  const raw = text.trim().replace(/%$/, "").trim();
  if (!raw) return null;
  if (!/^\d+$/.test(raw)) return "invalid";
  const n = Number(raw);
  return n >= 1 && n <= MAX_SALE_PERCENT ? n : "invalid";
}

const DHAKA_MS = 6 * 3_600_000; // Bangladesh: +06:00 all year

/** An ISO time as the `datetime-local` value in Dhaka time ("2027-01-12T18:00"). */
export function toDhakaInput(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(new Date(iso).getTime() + DHAKA_MS);
  return Number.isNaN(d.getTime()) ? "" : d.toISOString().slice(0, 16);
}

/** A `datetime-local` value (Dhaka time) as the instant it names, or null. */
export function fromDhakaInput(value: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return null;
  const d = new Date(`${value}:00+06:00`);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** "12 Jan, 6:00 pm" in Dhaka time; the year only when it is not this year's. */
export function formatWhen(iso: string, now = new Date()): string {
  const d = new Date(iso);
  const year = (x: Date) =>
    new Intl.DateTimeFormat("en-BD", { year: "numeric", timeZone: "Asia/Dhaka" }).format(x);
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    ...(year(d) === year(now) ? {} : { year: "numeric" }),
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
    timeZone: "Asia/Dhaka",
  })
    .format(d)
    .replace(/\s?(am|pm)$/i, (m) => ` ${m.trim().toLowerCase()}`);
}

/** The sale price the form names, in whole taka, or null while it names none. */
export function typedAmount(form: Pick<SaleForm, "by" | "text">, paid: number): number | null {
  if (form.by === "percent") {
    const pct = parsePercent(form.text);
    return typeof pct === "number" ? amountFromPercent(paid, pct) : null;
  }
  const raw = form.text.trim().replace(/,/g, "");
  return /^\d+$/.test(raw) && Number(raw) >= 1 ? Number(raw) : null;
}

/** What the Sale card sends, or why it cannot yet. */
export type SaleForm = {
  by: "amount" | "percent";
  text: string;
  starts: string;
  ends: string;
  flash: boolean;
  quantity: string;
  reason: string;
};

export type SaleFormError = "price" | "above" | "percent" | "dates" | "order" | "past" | "quantity";

export function saleBody(
  form: SaleForm,
  paid: number,
  now = new Date(),
): { body: Record<string, unknown>; amount: number } | { error: SaleFormError } {
  let amount: number;
  let byPart: Record<string, number>;
  if (form.by === "percent") {
    const pct = parsePercent(form.text);
    if (typeof pct !== "number") return { error: "percent" };
    amount = amountFromPercent(paid, pct);
    byPart = { percent: pct };
  } else {
    const raw = form.text.trim().replace(/,/g, "");
    if (!/^\d+$/.test(raw) || Number(raw) < 1) return { error: "price" };
    amount = Number(raw);
    byPart = { sale_amount: amount };
  }
  if (amount >= paid) return { error: "above" };
  const starts = fromDhakaInput(form.starts);
  const ends = fromDhakaInput(form.ends);
  if (!starts || !ends) return { error: "dates" };
  if (ends <= starts) return { error: "order" };
  if (ends <= now) return { error: "past" };
  let flash: { quantity: number } | null = null;
  if (form.flash) {
    const q = form.quantity.trim();
    if (!/^\d+$/.test(q) || Number(q) < 1 || Number(q) > MAX_DEAL_QUANTITY) {
      return { error: "quantity" };
    }
    flash = { quantity: Number(q) };
  }
  return {
    amount,
    body: {
      ...byPart,
      starts_at: form.starts,
      ends_at: form.ends,
      flash,
      ...(form.reason.trim() ? { below_margin_reason: form.reason.trim() } : {}),
    },
  };
}

/** The form filled from the open sale, or empty for a new one. */
export function formOf(s: Sale): SaleForm {
  const open = openSale(s);
  return {
    by: "amount",
    text: open?.amount != null ? String(open.amount) : "",
    starts: toDhakaInput(open?.starts_at ?? null),
    ends: toDhakaInput(open?.ends_at ?? null),
    flash: open?.flash != null,
    quantity: open?.flash?.quantity != null ? String(open.flash.quantity) : "",
    reason: "",
  };
}

/** Whether the form differs from what was saved (the switch between ৳ and % is not a change). */
export function formDirty(form: SaleForm, saved: SaleForm, paid: number | null): boolean {
  const amountOf = (f: SaleForm) => {
    if (f.by === "amount") return f.text.trim().replace(/,/g, "");
    const pct = parsePercent(f.text);
    return typeof pct === "number" && paid ? String(amountFromPercent(paid, pct)) : f.text.trim();
  };
  return (
    amountOf(form) !== amountOf(saved) ||
    form.starts !== saved.starts ||
    form.ends !== saved.ends ||
    form.flash !== saved.flash ||
    (form.flash && form.quantity.trim() !== saved.quantity.trim()) ||
    form.reason.trim() !== ""
  );
}
