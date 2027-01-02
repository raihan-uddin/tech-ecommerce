/**
 * Customers (issue 422, epic 2360): what is in the list's URL, what the API is asked, and how a
 * customer reads. No rule of the shop is decided here: Medusa's customer list searches and pages,
 * GET /admin/customers/:id/summary works out the figures, and every route answers for the role.
 */

import { ApiError } from "./api-state.ts";

export const PAGE_SIZE = 50;
/**
 * A role without `customers.export` reads the first ROW_CAP rows of the list only (server:
 * LIST_DEPTH_CAP in apps/backend/src/lib/rbac/guard.ts). Paging stops there; search finds the rest.
 */
export const ROW_CAP = 200;

export const KINDS = ["account", "guest"] as const;
export type Kind = (typeof KINDS)[number];

/** "Joined" filter: within the last so many days. */
export const JOINED = { "7d": 7, "30d": 30, "90d": 90, "365d": 365 } as const;
export type Joined = keyof typeof JOINED;

export type ListParams = { q: string; kind: Kind | ""; joined: Joined | ""; page: number };
export const DEFAULTS: ListParams = { q: "", kind: "", joined: "", page: 1 };

/**
 * The list's filters and page from the page's URL; anything unknown is the default. The search
 * text is never in the URL (names and mobile numbers would land in the browser history, logs and
 * shared links): the screen keeps it in its own state, so `q` is always "" here.
 */
export function parseParams(search: URLSearchParams): ListParams {
  const kind = search.get("kind") ?? "";
  const joined = search.get("joined") ?? "";
  const page = Number(search.get("page"));
  return {
    q: "",
    kind: (KINDS as readonly string[]).includes(kind) ? (kind as Kind) : "",
    joined: Object.hasOwn(JOINED, joined) ? (joined as Joined) : "",
    page: Number.isInteger(page) && page > 1 && page <= 10_000 ? page : 1,
  };
}

/** The page's query string for this state, without the defaults and never the search text. */
export function toSearch(p: ListParams): string {
  const out = new URLSearchParams();
  if (p.kind) out.set("kind", p.kind);
  if (p.joined) out.set("joined", p.joined);
  if (p.page > 1) out.set("page", String(p.page));
  return out.toString();
}

export function isFiltered(p: ListParams): boolean {
  return !!(p.q || p.kind || p.joined);
}

const LIST_FIELDS = "id,email,first_name,last_name,company_name,phone,has_account,created_at";

/**
 * Medusa's customer list for this state, newest first. `q` searches name, company, email and
 * mobile; `has_account` false is a guest (an order without an account). "Joined" counts whole
 * days from midnight in Dhaka (the shop's day, whatever the browser's time zone), so the address
 * stays the same all day (one cache entry). `now` makes it testable.
 */
export function listPath(p: ListParams, now: Date = new Date()): `/admin/${string}` {
  const out = new URLSearchParams({
    fields: LIST_FIELDS,
    order: "-created_at",
    limit: String(PAGE_SIZE),
    offset: String((p.page - 1) * PAGE_SIZE),
  });
  if (p.q) out.set("q", p.q);
  if (p.kind) out.set("has_account", p.kind === "account" ? "true" : "false");
  if (p.joined) {
    out.set("created_at[$gte]", dhakaDaysAgo(now, JOINED[p.joined]).toISOString());
  }
  return `/admin/customers?${out.toString()}`;
}

const DAY_MS = 24 * 60 * 60 * 1000;
/** Bangladesh is UTC+6 all year (no daylight saving). */
const DHAKA_OFFSET_MS = 6 * 60 * 60 * 1000;

/** Midnight in Dhaka, `days` days before today's Dhaka date. */
export function dhakaDaysAgo(now: Date, days: number): Date {
  const dhakaDay = Math.floor((now.getTime() + DHAKA_OFFSET_MS) / DAY_MS);
  return new Date((dhakaDay - days) * DAY_MS - DHAKA_OFFSET_MS);
}

/** Pages a role may open: all of them with `customers.export`, else up to ROW_CAP rows. */
export function pageCount(count: number, limited: boolean): number {
  const rows = limited ? Math.min(count, ROW_CAP) : count;
  return Math.max(1, Math.ceil(rows / PAGE_SIZE));
}

/** A page past the rows a limited role may read: the API would refuse it, so it is not asked. */
export function pastCap(page: number, limited: boolean): boolean {
  return limited && page * PAGE_SIZE > ROW_CAP;
}

/**
 * Whether to suggest phoning before cash on delivery: two or more cancelled orders, or two or
 * more returns. One of either happens to good customers too.
 */
export const RISK_AT = 2;
export function codRisk(o: { cancelled_count: number; returns_count: number }): boolean {
  return o.cancelled_count >= RISK_AT || o.returns_count >= RISK_AT;
}

/** The order on the Orders screen: its list with the order's drawer open. */
export const orderHref = (id: string) => `/orders?${new URLSearchParams({ order: id })}`;

export type Customer = {
  id: string;
  email: string | null;
  first_name: string | null;
  last_name: string | null;
  company_name: string | null;
  phone: string | null;
  has_account: boolean;
  created_at: string;
  addresses?: Address[];
};

export type Address = {
  id: string;
  address_name: string | null;
  first_name: string | null;
  last_name: string | null;
  company: string | null;
  address_1: string | null;
  address_2: string | null;
  city: string | null;
  province: string | null;
  postal_code: string | null;
  phone: string | null;
  is_default_shipping: boolean;
  is_default_billing: boolean;
};

export type CustomerList = { customers: Customer[]; count: number; offset: number; limit: number };

/** "First Last", else the company, else null (the screen says "No name"). */
export function nameOf(c: Pick<Customer, "first_name" | "last_name" | "company_name">) {
  const name = [c.first_name, c.last_name]
    .map((s) => s?.trim())
    .filter(Boolean)
    .join(" ");
  return name || c.company_name?.trim() || null;
}

/** An address as lines, empty parts left out. */
export function addressLines(a: Address): string[] {
  const name = [a.first_name, a.last_name]
    .map((s) => s?.trim())
    .filter(Boolean)
    .join(" ");
  const place = [a.city, a.province, a.postal_code]
    .map((s) => s?.trim())
    .filter(Boolean)
    .join(", ");
  return [name, a.company, a.address_1, a.address_2, place, a.phone]
    .map((s) => s?.trim() ?? "")
    .filter(Boolean);
}

const DETAIL_FIELDS = `${LIST_FIELDS},*addresses`;
export const customerPath = (id: string) =>
  `/admin/customers/${id}?fields=${encodeURIComponent(DETAIL_FIELDS)}` as const;
export const summaryPath = (id: string) => `/admin/customers/${id}/summary` as const;

export const ORDERS_SHOWN = 20;
const ORDER_FIELDS =
  "id,display_id,status,payment_status,fulfillment_status,total,currency_code,created_at";
export const ordersPath = (id: string) =>
  `/admin/orders?${new URLSearchParams({
    customer_id: id,
    fields: ORDER_FIELDS,
    order: "-created_at",
    limit: String(ORDERS_SHOWN),
  }).toString()}` as const;

export const QUOTES_SHOWN = 10;
export const quotationsPath = (id: string) =>
  `/admin/quotations?customer_id=${encodeURIComponent(id)}&limit=${QUOTES_SHOWN}` as const;

export const ACTIVITY_SHOWN = 20;
/** The audit log of this customer: changes staff made to the account and its addresses. */
export const activityPath = (id: string) =>
  `/admin/audit?entity_id=${encodeURIComponent(id)}&limit=${ACTIVITY_SHOWN}` as const;

/** GET /admin/customers/:id/summary (apps/backend/src/lib/customer-summary.ts). */
export type Summary = {
  customer_id: string;
  reviews_count: number;
  wishlist_count: number;
  orders: {
    count: number;
    cancelled_count: number;
    last_order_at: string | null;
    returns_count: number;
    total_spent: number;
    paid_total: number;
    average_order_value: number | null;
    currency_code: string;
  } | null;
  demand: {
    open_quotations: number;
    open_leads: number;
    active_alerts: number;
    deletion_requested_at: string | null;
  } | null;
};

export type OrderRow = {
  id: string;
  display_id: number | null;
  status: string;
  payment_status?: string;
  /** What came in beyond the total, in taka. */
  paid_too_much?: number;
  fulfillment_status?: string;
  total: number | null;
  created_at: string;
};

export type Quotation = {
  id: string;
  number: string;
  title: string | null;
  status: string;
  total?: number | null;
  quoted_at: string;
  expires_at?: string | null;
};

export type AuditEntry = {
  id: string;
  action: string;
  actor_email: string | null;
  created_at: string;
};

const HOST = /^[a-z0-9.-]+$/;

/** The customer in the Medusa admin (admin.<domain>), where changes are made for now. */
export function oldAdminCustomerHref(storeHost: string, id: string): string | null {
  if (!HOST.test(storeHost) || storeHost.includes("..")) return null;
  return `https://admin.${storeHost}/app/customers/${encodeURIComponent(id)}`;
}

/** Plain words for the audit actions about a customer; others show as they are stored. */
const ACTIONS: Record<string, string> = {
  "customers.create": "Customer added",
  "customers.update": "Details changed",
  "customers.addresses": "Address added",
  "customers.delete": "Address or account deleted",
  "customer.data_export": "Copy of personal data made",
  "customer.deletion_request": "Asked to delete the account",
  "customer.email_change_requested": "New email asked for",
  "customer.email_changed": "Email changed",
  "customer.email_confirmed": "Email confirmed",
  "customer.email_edit_refused": "Email change refused",
  "customer.email_recovery_started": "Link to add an email sent",
  "customer.email_recovery_stopped": "Link to add an email stopped",
  "customer.email_removed": "Email removed",
  "customer.erase": "Personal data erased",
  "customer.google_connected": "Google sign-in connected",
  "customer.google_created": "Account made with Google",
  "customer.google_disconnected": "Google sign-in removed",
  "customer.password_changed": "Password changed",
  "customer.phone_edit_refused": "Mobile change refused",
};

export function actionLabel(action: string): string {
  if (ACTIONS[action]) return ACTIONS[action];
  // POST /admin/customers/:id/addresses/:address: the generic action ends in the address id.
  if (/^customers\.cuaddr_/i.test(action)) return "Address changed";
  return action;
}

// --- Forgot the password, no email (issue 2000) ---

/** Owner only on the API (route-table.ts), rate-limited and audited there. */
export const emailRecoveryPath = (id: string) => `/admin/customers/${id}/email-recovery` as const;

export type RecoveryProof = "recent_order" | "id_with_name";
export type RecoveryForm = {
  email: string;
  called: boolean;
  proof: RecoveryProof | "";
  locale: "en" | "bn";
};

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** A plain check of the form while typing; the API checks the address itself. */
export const looksLikeEmail = (value: string) => EMAIL.test(value.trim());

/** The body `POST …/email-recovery` takes, or null while a check or the address is missing. */
export function recoveryBody(form: RecoveryForm) {
  if (!form.called || !form.proof || !looksLikeEmail(form.email)) return null;
  return {
    new_email: form.email.trim(),
    called_number: true as const,
    proof: form.proof,
    locale: form.locale,
  };
}

/**
 * The card is for the Owner, on an account without an email. After a link was sent on this visit
 * it stays, also once the email is there, with what to tell the customer.
 */
export const showsRecovery = (c: Customer, owner: boolean, sentHere: boolean) =>
  owner && c.has_account && (!c.email || sentHere);

export type RecoveryError =
  | "has_email"
  | "no_password"
  | "email_in_use"
  | "not_found"
  | "too_many"
  | "forbidden"
  | "invalid"
  | "unavailable";

/** Which text a refused send shows. The API's own message is never shown (api-state.ts). */
export function recoveryError(err: unknown): RecoveryError {
  if (!(err instanceof ApiError)) return "unavailable";
  if (err.status === 409) {
    if (err.code === "has_email" || err.code === "no_password" || err.code === "email_in_use") {
      return err.code;
    }
    return "unavailable";
  }
  if (err.status === 404) return "not_found";
  if (err.status === 429) return "too_many";
  if (err.status === 403) return "forbidden";
  if (err.status === 400) return "invalid";
  return "unavailable";
}
