import { formatNumber } from "@technova/ui";
import { orderAmounts, type AmountsLine, type AmountsOrder } from "@technova/clients/order-amounts";
import { isOrderId } from "./admin-api.ts";
import { ORDERS } from "./messages.ts";

/**
 * Orders (issue 2360, B05 149:2125): what is in the URL, what the order queue is asked, and how a
 * row reads. No rule of the shop is decided here: GET /admin/order-queue filters, counts and pages
 * (apps/backend/src/lib/order-queue.ts), and answers for the role itself.
 */

/** The queue's tabs in working order, as the route names them. */
export const TABS = [
  "all",
  "new",
  "paid",
  "packed",
  "shipped",
  "delivered",
  "returns",
  "cancelled",
] as const;
export type Tab = (typeof TABS)[number];
export type Status = Exclude<Tab, "all">;

export const PAYMENTS = ["cod", "showroom", "other"] as const;
export const DELIVERIES = ["inside_dhaka", "outside_dhaka", "pickup", "other"] as const;
export const COD_CALLS = [
  "none",
  "confirmed",
  "no_answer",
  "call_again",
  "cancel_requested",
] as const;
export type Payment = (typeof PAYMENTS)[number];
export type Delivery = (typeof DELIVERIES)[number];
export type CodCall = Exclude<(typeof COD_CALLS)[number], "none">;
/** Courier filter value for an order to deliver that has no courier yet (server: NO_COURIER). */
export const NO_COURIER = "none";

/** One row of GET /admin/order-queue (QueueRow in the backend). */
export type QueueRow = {
  id: string;
  display_id: number;
  created_at: string;
  customer: string | null;
  phone: string | null;
  district: string | null;
  address: string | null;
  items: { title: string; quantity: number }[];
  total: number;
  payment: Payment;
  paid: boolean;
  /** What came in beyond the total, in taka: the Owner decides what happens with it. */
  paid_too_much: number;
  cod_call: CodCall | null;
  delivery: Delivery;
  courier: string | null;
  tracking_number: string | null;
  status: Status;
  stock_short: boolean;
  to_pack: { id: string; quantity: number }[];
};

export type QueueResponse = {
  orders: QueueRow[];
  count: number;
  counts: Record<Tab, number>;
  districts: string[];
  couriers: string[];
  capped: boolean;
  /** The date range the server used (YYYY-MM-DD); it narrows it for a limited role. */
  from?: string;
  to?: string;
};

export const PAGE_SIZE = 50;
/**
 * A role without `customers.export` reads the first ROW_CAP rows of a result only (server:
 * LIST_DEPTH_CAP); the pager stays inside, so the server's refusal is never shown.
 */
export const ROW_CAP = 200;

export type ListParams = {
  tab: Tab;
  payment: Payment | "";
  delivery: Delivery | "";
  courier: string;
  codCall: (typeof COD_CALLS)[number] | "";
  page: number;
  /** The order open in the drawer. */
  order: string;
};

export const DEFAULTS: ListParams = {
  tab: "all",
  payment: "",
  delivery: "",
  courier: "",
  codCall: "",
  page: 1,
  order: "",
};

const oneOf = <T extends string>(list: readonly T[], value: string | null): T | "" =>
  list.find((v) => v === value) ?? "";

/**
 * The list's state from the page's URL; anything unknown is the default. The search text is not
 * in it: names and phone numbers would stay in the browser's history and in a sign-in `next`.
 */
export function parseParams(search: URLSearchParams): ListParams {
  const page = Number(search.get("page"));
  const courier = (search.get("courier") ?? "").trim().slice(0, 100);
  const order = search.get("order") ?? "";
  return {
    tab: oneOf(TABS, search.get("tab")) || "all",
    payment: oneOf(PAYMENTS, search.get("payment")),
    delivery: oneOf(DELIVERIES, search.get("delivery")),
    courier,
    codCall: oneOf(COD_CALLS, search.get("cod_call")),
    page: Number.isInteger(page) && page > 1 && page <= 10_000 ? page : 1,
    order: isOrderId(order) ? order : "",
  };
}

/** The page's query string for this state, without the defaults. */
export function toSearch(p: ListParams): string {
  const out = new URLSearchParams();
  if (p.tab !== "all") out.set("tab", p.tab);
  if (p.payment) out.set("payment", p.payment);
  if (p.delivery) out.set("delivery", p.delivery);
  if (p.courier) out.set("courier", p.courier);
  if (p.codCall) out.set("cod_call", p.codCall);
  if (p.page > 1) out.set("page", String(p.page));
  if (p.order) out.set("order", p.order);
  return out.toString();
}

/** The queue request for this state. */
export function queuePath(p: ListParams): `/admin/${string}` {
  const out = new URLSearchParams({
    tab: p.tab,
    limit: String(PAGE_SIZE),
    offset: String((p.page - 1) * PAGE_SIZE),
  });
  if (p.payment) out.set("payment", p.payment);
  if (p.delivery) out.set("delivery", p.delivery);
  if (p.courier) out.set("courier", p.courier);
  if (p.codCall) out.set("cod_call", p.codCall);
  return `/admin/order-queue?${out.toString()}`;
}

/** Any filter narrows the list (the tab is not a filter: its count shows). */
export function isFiltered(p: ListParams): boolean {
  return !!(p.payment || p.delivery || p.courier || p.codCall);
}

/** How many pages the pager walks through. */
export function pageCount(count: number, limited: boolean): number {
  return Math.max(1, Math.ceil((limited ? Math.min(count, ROW_CAP) : count) / PAGE_SIZE));
}

// --- Search: Medusa's own order list searches number, name, phone and email. ---

export const SEARCH_LIMIT = 20;
const SEARCH_FIELDS =
  "id,display_id,created_at,total,shipping_address.first_name,shipping_address.last_name,shipping_address.city";

export type SearchHit = {
  id: string;
  display_id: number;
  created_at: string;
  total: number;
  shipping_address?: {
    first_name?: string | null;
    last_name?: string | null;
    city?: string | null;
  } | null;
};

export function searchPath(q: string): `/admin/${string}` {
  // "#1234" and "1234" find the same order.
  const text = q.replace(/^#/, "").trim();
  const out = new URLSearchParams({
    q: text,
    fields: SEARCH_FIELDS,
    limit: String(SEARCH_LIMIT),
    offset: "0",
    order: "-created_at",
  });
  return `/admin/orders?${out.toString()}`;
}

// --- The order drawer ---

const DETAIL_FIELDS = [
  "id",
  "display_id",
  "created_at",
  "email",
  "metadata",
  // What orderAmounts reads (packages/clients), as the invoice asks it (lib/invoice/data.ts).
  "total",
  "item_total",
  "item_discount_total",
  "shipping_total",
  "credit_line_total",
  "promotions.id",
  "promotions.code",
  "promotions.is_automatic",
  "items.id",
  "items.title",
  "items.product_title",
  "items.variant_title",
  "items.variant_sku",
  "items.thumbnail",
  "items.quantity",
  "items.unit_price",
  "items.original_total",
  "items.total",
  "items.adjustments.code",
  "items.adjustments.promotion_id",
  "items.adjustments.is_tax_inclusive",
  "items.adjustments.amount",
  "items.detail.return_received_quantity",
  "items.detail.return_dismissed_quantity",
  "items.tax_lines.rate",
  "items.tax_lines.total",
  "items.metadata",
  "shipping_methods.tax_lines.rate",
  "shipping_methods.tax_lines.total",
  "shipping_address.first_name",
  "shipping_address.last_name",
  "shipping_address.phone",
  "shipping_address.address_1",
  "shipping_address.address_2",
  "shipping_address.city",
  "shipping_address.province",
  "shipping_address.postal_code",
  "fulfillments.id",
  "fulfillments.created_at",
  "fulfillments.shipped_at",
  "fulfillments.delivered_at",
  "fulfillments.canceled_at",
  "fulfillments.metadata",
  "fulfillments.labels.tracking_number",
].join(",");

export const detailPath = (id: string): `/admin/${string}` =>
  `/admin/orders/${id}?fields=${encodeURIComponent(DETAIL_FIELDS)}`;

/**
 * The queue's rows of the day an order was placed (Dhaka): its stage and payment as the queue
 * works them out, for an order opened from the search or a link. One day fits in one page; a
 * role without customers.export may read it too (200 rows, 1 day).
 */
export function dayQueuePath(createdAt: string): `/admin/${string}` {
  const day = new Date(Date.parse(createdAt) + 6 * 3600_000).toISOString().slice(0, 10);
  const out = new URLSearchParams({ tab: "all", from: day, to: day, limit: "200", offset: "0" });
  return `/admin/order-queue?${out.toString()}`;
}

export type AmountRow = { label: string; amount: number };

/**
 * The drawer's amounts, the same as the invoice and the customer's order page (orderAmounts,
 * issue 2122): products before the discount, each discount, what came back, delivery, the
 * payment fee, an adjustment (a credit line), then the total. The VAT is inside the total.
 */
export function amountRows(order: OrderDetail) {
  const a = orderAmounts(order);
  const D = ORDERS.drawer;
  const rows: AmountRow[] = [
    { label: D.subtotal, amount: a.subtotal },
    ...a.discounts.map((d) => ({
      label: d.code ? D.coupon(d.code) : D.discount,
      amount: -d.amount,
    })),
    ...(a.returned > 0 ? [{ label: D.returned, amount: -a.returned }] : []),
    { label: D.shipping, amount: a.delivery },
    ...(a.fee ? [{ label: D.fee(String(a.fee.percent)), amount: a.fee.amount }] : []),
    ...(a.adjustment ? [{ label: D.adjustment, amount: a.adjustment }] : []),
  ];
  return {
    // The unit price as the invoice shows it: the line as ordered, VAT inside, per unit.
    items: a.items.map((i) => ({ ...i, unitPrice: i.ordered / Number(i.line.quantity || 1) })),
    rows,
    vat: a.vat.map((v) => ({ label: D.vat(String(v.rate_pct)), amount: v.amount })),
    total: a.total,
  };
}

/** A parcel's courier: the queue's name for it, "Own delivery", or the code as stored. */
export function courierLabel(code: string | null, named: string | null): string | null {
  if (!code) return null;
  if (code === "own_delivery") return ORDERS.courier.own;
  return named && named.toLowerCase() === code.toLowerCase() ? named : code;
}

/** The order's invoice through the pass-through (issue 2406): a PDF, opened in a new tab. */
export const invoiceHref = (id: string, locale: "en" | "bn"): string =>
  `/api/admin/orders/${id}/invoice.pdf?locale=${locale}`;

export const historyPath = (id: string): `/admin/${string}` =>
  `/admin/audit?${new URLSearchParams({ entity_id: id, limit: "20", offset: "0" }).toString()}`;

export type OrderAddress = {
  first_name?: string | null;
  last_name?: string | null;
  phone?: string | null;
  address_1?: string | null;
  address_2?: string | null;
  city?: string | null;
  province?: string | null;
  postal_code?: string | null;
};

export type OrderItem = AmountsLine & {
  id: string;
  title: string;
  product_title?: string | null;
  variant_title?: string | null;
  variant_sku?: string | null;
  thumbnail?: string | null;
  quantity: number;
  unit_price: number;
};

export type OrderDetail = Omit<AmountsOrder<OrderItem>, "items" | "total"> & {
  id: string;
  display_id: number;
  created_at: string;
  email?: string | null;
  total: number;
  metadata?: Record<string, unknown> | null;
  items?: OrderItem[];
  shipping_address?: OrderAddress | null;
  fulfillments?: {
    id: string;
    created_at: string;
    shipped_at?: string | null;
    delivered_at?: string | null;
    canceled_at?: string | null;
    metadata?: Record<string, unknown> | null;
    labels?: { tracking_number?: string | null }[];
  }[];
};

export type AuditEntry = {
  id: string;
  actor_email?: string | null;
  actor_role: string | null;
  action: string;
  created_at: string;
};

export type Note = {
  kind: "note" | "call";
  text: string;
  by: string | null;
  at: string;
  outcome?: CodCall;
};

const text = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v : null);

/**
 * Staff notes and COD calls of an order, newest first. Both are lists the API appends to
 * (`metadata.staff_notes`, `metadata.cod_call`); anything not shaped like an entry is left out.
 */
export function notesOf(metadata: OrderDetail["metadata"]): Note[] {
  const list = (key: string) => {
    const v = metadata?.[key];
    return Array.isArray(v) ? (v as Record<string, unknown>[]) : [];
  };
  const notes: Note[] = list("staff_notes").flatMap((n) => {
    const at = text(n?.at);
    const body = text(n?.text);
    return at && body ? [{ kind: "note" as const, text: body, by: text(n.staff_name), at }] : [];
  });
  const calls: Note[] = list("cod_call").flatMap((c) => {
    const at = text(c?.at);
    const outcome = COD_CALLS.find((o) => o !== "none" && o === c?.outcome) as CodCall | undefined;
    return at && outcome
      ? [{ kind: "call" as const, text: text(c.note) ?? "", by: text(c.staff_email), at, outcome }]
      : [];
  });
  return [...notes, ...calls].sort((a, b) => b.at.localeCompare(a.at));
}

// --- Writing a COD call or a staff note (issue 2405) ---

/** The API's limits (zod .max, UTF-16 units): CodCallBody's note and STAFF_NOTE_MAX. */
export const COD_NOTE_MAX = 500;
export const STAFF_NOTE_MAX = 1000;

export const codCallPath = (id: string): `/admin/${string}` => `/admin/orders/${id}/cod-call`;
export const notesPath = (id: string): `/admin/${string}` => `/admin/orders/${id}/notes`;

/** What Save sends for a call, or null while no result is chosen or the note is too long. */
export function codCallBody(
  outcome: CodCall | "",
  note: string,
): { outcome: CodCall; note: string } | null {
  const trimmed = note.trim();
  if (!outcome || trimmed.length > COD_NOTE_MAX) return null;
  return { outcome, note: trimmed };
}

/** What Add note sends, or null while the note is empty or too long. */
export function staffNoteBody(note: string): { text: string } | null {
  const trimmed = note.trim();
  if (!trimmed || trimmed.length > STAFF_NOTE_MAX) return null;
  return { text: trimmed };
}

/** "Rahim Uddin", or null. */
export function personName(a: OrderAddress | null | undefined): string | null {
  return [a?.first_name, a?.last_name].filter(Boolean).join(" ") || null;
}

/** The address lines, as the customer gave them. */
export function addressLines(a: OrderAddress | null | undefined): string[] {
  return [
    a?.address_1,
    a?.address_2,
    [a?.city, a?.province].filter(Boolean).join(", "),
    a?.postal_code,
  ]
    .map((l) => l?.trim() ?? "")
    .filter(Boolean);
}

// --- How a row reads ---

/** "#1042" */
export const orderNumber = (displayId: number) => `#${displayId}`;

/** "2 × Dome camera, 1 × Cable +1" */
export function itemsLine(items: QueueRow["items"], max = 2): string {
  const shown = items.slice(0, max).map((i) => `${formatNumber(i.quantity)} × ${i.title}`);
  const more = items.length - shown.length;
  return shown.join(", ") + (more > 0 ? ` +${formatNumber(more)}` : "");
}

/** How long ago the order came in: "12m", "5h", "3d" (B05's card pill). */
export function ageText(createdAt: string, now: number = Date.now()): string {
  const minutes = Math.max(0, Math.floor((now - Date.parse(createdAt)) / 60_000));
  if (minutes < 60) return ORDERS.age.minutes(formatNumber(minutes));
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return ORDERS.age.hours(formatNumber(hours));
  return ORDERS.age.days(formatNumber(Math.floor(hours / 24)));
}

const dhakaTime = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  timeZone: "Asia/Dhaka",
});

/** "4 Dec 2026, 14:05" in Dhaka time. */
export const dateTime = (iso: string) => dhakaTime.format(new Date(iso));

/** A day of the server's range (YYYY-MM-DD, Dhaka) as "4 Dec 2026". */
export const dayText = (day: string) =>
  new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "Asia/Dhaka",
  }).format(new Date(`${day}T00:00:00+06:00`));

/** The courier cell: "Pathao · DX123", "Pathao", "No courier yet" or nothing for a pickup. */
export function courierCell(
  row: Pick<QueueRow, "courier" | "tracking_number" | "delivery" | "status">,
): string {
  if (row.courier) return [row.courier, row.tracking_number].filter(Boolean).join(" · ");
  if (row.delivery === "pickup") return ORDERS.courier.pickup;
  return row.status === "cancelled" ? "" : ORDERS.courier.none;
}

/** An audit action code as words: "order.cod_call" → "Order cod call". */
export function actionText(action: string): string {
  const words = action.replace(/[._]+/g, " ").trim();
  return words ? words[0]!.toUpperCase() + words.slice(1) : action;
}

/** Which sentence a refused call or note gets: the role, a gone order, or anything else. */
export function writeFailure(status: number | null): "forbidden" | "notFound" | "other" {
  return status === 403 ? "forbidden" : status === 404 ? "notFound" : "other";
}
