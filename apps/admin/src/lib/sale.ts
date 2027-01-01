/**
 * "Put on sale" on the product screen (issue 2390): what the Sale card reads and the plain checks
 * it makes before sending. The server decides the rest (apps/backend/src/lib/variant-sale.ts):
 * the price below what customers pay, the dates, the margin rule, the rights and the audit log.
 */

export type SaleState = "current" | "upcoming" | "ended" | "cancelled";

export type OwnSale = {
  price_list_id: string;
  /** For the "changed meanwhile" check of a save or an end. */
  updated_at?: string | null;
  state: SaleState;
  starts_at: string | null;
  ends_at: string | null;
  amount: number | null;
  percent: number | null;
  flash: { quantity: number | null; sold_out: boolean } | null;
};

export type OtherSale = Omit<OwnSale, "flash" | "updated_at"> & { title: string };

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
 * Whether an own current sale is charged: not when its flash quantity is sold (its price is out of
 * the list), nor when the price customers pay fell to or below it since (the cart takes the lower).
 */
export const applies = (x: OwnSale, paid: number | null) =>
  !x.flash?.sold_out && x.amount !== null && (paid === null || x.amount < paid);

/**
 * The sale customers get now: the lowest current price among the variant's own sale and the
 * campaigns (the cart charges the lowest), or null.
 */
export function saleNow(s: Sale): (OwnSale | OtherSale) | null {
  const live = [...s.sales.filter((x) => applies(x, s.paid_amount)), ...s.other_sales].filter(
    (x) =>
      x.state === "current" &&
      x.amount !== null &&
      (s.paid_amount === null || x.amount < s.paid_amount),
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

/** Whole taka as staff type it, with or without grouping commas; null for anything else. */
const takaOf = (text: string): number | null => {
  const raw = text.trim().replace(/,/g, "");
  return /^\d+$/.test(raw) && Number(raw) >= 1 ? Number(raw) : null;
};

/**
 * The editor's input. The price and the percent are kept apart: `typed` names the one the person
 * typed (null: neither, the price comes from the saved sale), and that one decides the sale
 * price. The other is worked out at the ৳/% switch from the price customers pay then, so a
 * switch alone changes nothing, and 18,000 → % → ৳ stays 18,000.
 */
export type SaleForm = {
  by: "amount" | "percent";
  typed: "amount" | "percent" | null;
  amount: string;
  percent: string;
  starts: string;
  ends: string;
  flash: boolean;
  quantity: string;
  reason: string;
};

/** The sale price the form names, in whole taka, or null. */
export function typedAmount(form: SaleForm, paid: number): number | null {
  if ((form.typed ?? "amount") === "amount") return takaOf(form.amount);
  const pct = parsePercent(form.percent);
  return typeof pct === "number" ? amountFromPercent(paid, pct) : null;
}

/** The person types in the field shown. */
export const typed = (form: SaleForm, text: string): SaleForm =>
  form.by === "amount"
    ? { ...form, typed: "amount", amount: text }
    : { ...form, typed: "percent", percent: text };

/**
 * What the field shown says: what was typed in it, or else the value worked out now from the
 * other half and the price customers pay now, so it is always what Save sends.
 */
export function shownValue(form: SaleForm, paid: number | null): string {
  if (form.by === (form.typed ?? "amount"))
    return form.by === "amount" ? form.amount : form.percent;
  if (paid === null) return "";
  const amount = typedAmount(form, paid);
  if (form.by === "amount") return amount !== null ? String(amount) : "";
  return amount !== null && amount < paid
    ? String(Math.round(percentFromAmount(paid, amount)))
    : "";
}

/** The ৳/% switch: only what is shown changes, never the sale price. */
export const switched = (form: SaleForm, by: SaleForm["by"]): SaleForm => ({ ...form, by });

export type SaleFormError =
  "price" | "above" | "percent" | "dates" | "order" | "past" | "quantity" | "reason";

/** The field an error belongs to, to put the focus there. */
export const errorField = (e: SaleFormError) =>
  e === "dates" || e === "order"
    ? "starts"
    : e === "past"
      ? "ends"
      : e === "quantity" || e === "reason"
        ? e
        : "price";

/**
 * What the Sale card sends, or why it cannot yet. The price is sent as the amount shown, also
 * when given as a percent, so what is saved is what the person saw. `withReason`: the reason
 * field is shown (an Owner below the margin); it then needs 3 to 500 characters, and a hidden
 * reason is never sent.
 */
export function saleBody(
  form: SaleForm,
  paid: number,
  now = new Date(),
  withReason = false,
): { body: Record<string, unknown>; amount: number } | { error: SaleFormError } {
  const byPercent = (form.typed ?? "amount") === "percent";
  if (byPercent && typeof parsePercent(form.percent) !== "number") return { error: "percent" };
  const amount = typedAmount(form, paid);
  if (amount === null) return { error: "price" };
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
  const reason = form.reason.trim();
  if (withReason && (reason.length < 3 || reason.length > 500)) return { error: "reason" };
  return {
    amount,
    body: {
      sale_amount: amount,
      starts_at: form.starts,
      ends_at: form.ends,
      flash,
      ...(withReason ? { below_margin_reason: reason } : {}),
    },
  };
}

/** The form filled from the open sale, or empty for a new one. */
export function formOf(s: Sale): SaleForm {
  const open = openSale(s);
  const amount = open?.amount ?? null;
  return {
    by: "amount",
    typed: null,
    amount: amount !== null ? String(amount) : "",
    percent: "",
    starts: toDhakaInput(open?.starts_at ?? null),
    ends: toDhakaInput(open?.ends_at ?? null),
    flash: open?.flash != null,
    quantity: open?.flash?.quantity != null ? String(open.flash.quantity) : "",
    reason: "",
  };
}

/**
 * Whether the form differs from what was saved: the sale price, the dates and the flash deal.
 * The ৳/% switch is no change, nor is a reason alone (it only goes with a price below the margin).
 */
export function formDirty(form: SaleForm, saved: SaleForm, paid: number | null): boolean {
  const amountOf = (f: SaleForm) => {
    const v = paid ? typedAmount(f, paid) : null;
    return v === null ? ((f.typed ?? "amount") === "amount" ? f.amount : f.percent).trim() : v;
  };
  return (
    amountOf(form) !== amountOf(saved) ||
    form.starts !== saved.starts ||
    form.ends !== saved.ends ||
    form.flash !== saved.flash ||
    (form.flash && form.quantity.trim() !== saved.quantity.trim())
  );
}

export type Expected = { price_list_id: string | null; updated_at: string | null };

/** The open sale a save or an end is made from. */
export function expectedOf(s: Sale): Expected {
  const open = openSale(s);
  return { price_list_id: open?.price_list_id ?? null, updated_at: open?.updated_at ?? null };
}

export function endPath(variant: string, e: Expected): `/admin/${string}` {
  const q = new URLSearchParams({
    price_list_id: e.price_list_id ?? "",
    updated_at: e.updated_at ?? "",
  });
  return `${salePath(variant)}?${q.toString()}`;
}

/**
 * The Sale card's editor: the input, the form it was filled from (`base`), and the open sale
 * that form came from (`expected`, sent with a save or an end, so a change by someone else is
 * refused rather than written over). `expected` moves only when the form is filled again, or on
 * this card's own save or end; never on a mere read (review of #2412).
 */
export type Editor = { form: SaleForm; base: SaleForm; expected: Expected; changed: boolean };

export const editorOf = (s: Sale): Editor => {
  const form = formOf(s);
  return { form, base: form, expected: expectedOf(s), changed: false };
};

const sameExpected = (a: Expected, b: Expected) =>
  a.price_list_id === b.price_list_id && a.updated_at === b.updated_at;

export type EditorEvent =
  /** A read of the sale (a refetch, another card's save). */
  | { type: "read"; sale: Sale }
  /** This card's save was answered; `sent` is the input it was made from. */
  | { type: "saved"; sale: Sale; sent: SaleForm }
  /** This card's end was answered, or "Load again": filled anew. */
  | { type: "filled"; sale: Sale }
  | { type: "input"; form: SaleForm };

export function editorStep(e: Editor, ev: EditorEvent, paid: number | null): Editor {
  switch (ev.type) {
    case "input":
      return { ...e, form: ev.form };
    case "filled":
      return editorOf(ev.sale);
    case "saved": {
      const next = editorOf(ev.sale);
      // The reason goes with the save it was sent with; one typed during the save stays.
      const reason = e.form.reason.trim() === ev.sent.reason.trim() ? "" : e.form.reason;
      // Typing during the save is kept (and stays unsaved).
      const kept = formDirty(e.form, ev.sent, paid) || e.form.by !== ev.sent.by;
      return { ...next, form: kept ? { ...e.form, reason } : { ...next.form, reason } };
    }
    case "read": {
      const now = expectedOf(ev.sale);
      if (sameExpected(now, e.expected)) return e;
      // Another open sale, or the same one changed: an untouched form follows it; unsaved input
      // stays, and so does the sale it was made from, with "changed meanwhile".
      if (!formDirty(e.form, e.base, paid)) return editorOf(ev.sale);
      return { ...e, changed: true };
    }
  }
}
