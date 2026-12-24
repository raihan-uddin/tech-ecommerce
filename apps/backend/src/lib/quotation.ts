import { formatTicketNumber } from "./ticket-number";

/**
 * Saved builder packages and quotations (issues 607, 225, 227): the pure rules, unit-tested in
 * `__tests__/quotation.unit.spec.ts`. The routes are under `api/store/customers/me/`.
 *
 * Owner, 15 Dec and 21 Dec 2026: a quote is not a price promise. The 7 days are only the window
 * in which Accept works; Accept prices the package again and, when anything changed, asks the
 * customer to confirm the new total (`409 price_changed`).
 */

/** Days a quotation can be accepted. Not a price hold. */
export const QUOTE_VALID_DAYS = 7;
/** Saved packages per customer. */
export const MAX_SAVED_PACKAGES = 50;
/** New quotations a customer can ask for in 24 hours (security review M2). */
export const MAX_QUOTATIONS_PER_DAY = 20;
/** Quotations listed per customer (newest first). */
export const OWN_QUOTATIONS_LIMIT = 100;

/** `Q-YYYY-NNNNN`: the contact ticket format (year in Asia/Dhaka) with a Q. */
export const formatQuotationNumber = (seq: number, at: Date = new Date()) =>
  formatTicketNumber(seq, at).replace(/^C-/, "Q-");

const DHAKA_OFFSET_MS = 6 * 60 * 60 * 1000; // Asia/Dhaka is UTC+6 all year (no DST)

/**
 * The end of the 7th day after `quotedAt`, in Dhaka: a quote made on 21 Dec can be accepted
 * until 28 Dec 23:59:59.999 Dhaka time, so "Valid until 28 Dec" holds for that whole day.
 */
export function quotationExpiry(quotedAt: Date): Date {
  const dhaka = new Date(quotedAt.getTime() + DHAKA_OFFSET_MS);
  const endOfDay = Date.UTC(
    dhaka.getUTCFullYear(),
    dhaka.getUTCMonth(),
    dhaka.getUTCDate() + QUOTE_VALID_DAYS,
    23,
    59,
    59,
    999,
  );
  return new Date(endOfDay - DHAKA_OFFSET_MS);
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * When a quotation's own share link ends (issue 1786): `days` after the quotation expires, or
 * after the link was made when that is later (a new link on an old quotation works too).
 */
export const linkEndsAt = (expiresAt: Date | string, linkMade: Date | string, days: number) =>
  new Date(Math.max(new Date(expiresAt).getTime(), new Date(linkMade).getTime()) + days * DAY_MS);

export type ShownStatus = "quoted" | "accepted" | "cancelled" | "expired";

/** What the customer sees: `quoted` past its expiry is `expired` (never stored). */
export function quotationStatus(
  q: { status: string; expires_at: Date | string },
  now: Date = new Date(),
): ShownStatus {
  if (q.status === "quoted" && new Date(q.expires_at).getTime() <= now.getTime()) return "expired";
  return q.status as ShownStatus;
}

/** One priced line as stored on a saved package or a quotation (whole taka). */
export type StoredLine = {
  role: string;
  variant_id: string;
  product_id: string;
  title: string;
  quantity: number;
  unit_price: number;
  total: number;
  mount?: string;
};

/** The engine's lines as stored: no thumbnails, paths or reasons, and never a cost. */
export function storedLines(
  lines: readonly {
    role: string;
    variant_id: string;
    product_id: string;
    title: string;
    quantity: number;
    unit_price: number;
    total: number;
    mount?: string;
  }[],
): StoredLine[] {
  return lines.map((l) => ({
    role: l.role,
    variant_id: l.variant_id,
    product_id: l.product_id,
    title: l.title,
    quantity: l.quantity,
    unit_price: l.unit_price,
    total: l.total,
    ...(l.mount ? { mount: l.mount } : {}),
  }));
}

/** A line whose part, quantity or price is not what was quoted. `null` = not in that package. */
export type LineChange = {
  role: string;
  variant_id: string;
  title: string;
  from: { quantity: number; unit_price: number } | null;
  to: { quantity: number; unit_price: number } | null;
};

const lineKey = (l: StoredLine) => `${l.role}|${l.variant_id}|${l.mount ?? ""}`;

/** Every line that differs between the quoted package and today's, quoted order first. */
export function lineChanges(quoted: StoredLine[], now: StoredLine[]): LineChange[] {
  const today = new Map(now.map((l) => [lineKey(l), l]));
  const before = new Map(quoted.map((l) => [lineKey(l), l]));
  const out: LineChange[] = [];
  const side = (l: StoredLine | undefined) =>
    l ? { quantity: l.quantity, unit_price: l.unit_price } : null;
  for (const q of quoted) {
    const n = today.get(lineKey(q));
    if (!n || n.quantity !== q.quantity || n.unit_price !== q.unit_price) {
      out.push({
        role: q.role,
        variant_id: q.variant_id,
        title: q.title,
        from: side(q),
        to: side(n),
      });
    }
  }
  for (const n of now) {
    if (!before.has(lineKey(n))) {
      out.push({ role: n.role, variant_id: n.variant_id, title: n.title, from: null, to: side(n) });
    }
  }
  return out;
}

/**
 * Whether Accept may go ahead: when today's total is the quoted one or lower and only prices
 * changed (the same parts and quantities; owner, 15 Dec 2026: a lower price is taken without
 * asking, for example a quantity tier, issue 1510), or when the customer confirmed today's total
 * (`accept_total`). A higher total, or a part or quantity that changed, answers
 * `409 price_changed`.
 */
export function acceptAllowed(input: {
  quotedTotal: number;
  total: number;
  changes: LineChange[];
  acceptTotal?: number;
}): boolean {
  const priceOnly = input.changes.every(
    (c) => c.from !== null && c.to !== null && c.from.quantity === c.to.quantity,
  );
  if (input.total <= input.quotedTotal && priceOnly) return true;
  return input.acceptTotal === input.total;
}
