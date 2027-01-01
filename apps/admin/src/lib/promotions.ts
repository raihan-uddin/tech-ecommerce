/**
 * Promotions (issue 2391): sale campaigns and flash deals are Medusa sale price lists; coupons are
 * Medusa promotions (Owner only). This file holds what the screens decide on their own: dates in
 * Dhaka time, a list's state, and the checks before a save. The API decides everything else.
 */

/** Dhaka has no daylight saving: always UTC+6. */
const DHAKA_OFFSET_MS = 6 * 3_600_000;

/**
 * An ISO time as a `datetime-local` value in Dhaka ("2027-01-05T10:00"), or "". Seconds are kept
 * when there are any ("…T23:59:59"), so saving an unchanged end does not move it.
 */
export function toDhakaInput(iso: string | null | undefined): string {
  if (!iso) return "";
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return "";
  const local = new Date(t + DHAKA_OFFSET_MS).toISOString();
  return local.slice(17, 19) === "00" ? local.slice(0, 16) : local.slice(0, 19);
}

/** A `datetime-local` value typed in Dhaka time, as an ISO time; null for "" or nonsense. */
export function fromDhakaInput(value: string): string | null {
  const m = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2})(:\d{2})?$/.exec(value);
  if (!m) return null;
  const t = Date.parse(`${m[1]}${m[2] ?? ":00"}+06:00`);
  return Number.isNaN(t) ? null : new Date(t).toISOString();
}

const dhakaFormat = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
  timeZone: "Asia/Dhaka",
});

/** "5 Jan, 10:00" in Dhaka time. */
export function formatDhaka(iso: string): string {
  return dhakaFormat.format(new Date(iso));
}

/** "5 Jan, 10:00 → 15 Jan, 23:59", "From 5 Jan, 10:00", "Until …" or "Always". */
export function formatRun(starts: string | null, ends: string | null, T: RunTexts): string {
  if (starts && ends) return `${formatDhaka(starts)} → ${formatDhaka(ends)}`;
  if (starts) return T.from(formatDhaka(starts));
  if (ends) return T.until(formatDhaka(ends));
  return T.always;
}
export type RunTexts = {
  from: (d: string) => string;
  until: (d: string) => string;
  always: string;
};

export type RunState = "draft" | "upcoming" | "live" | "ended";

/** Where a price list or a coupon is now: switched off, not started, running, or over. */
export function runState(
  item: { status?: string | null; starts_at?: string | null; ends_at?: string | null },
  now: number,
): RunState {
  if (item.ends_at && new Date(item.ends_at).getTime() <= now) return "ended";
  if (item.status !== "active") return "draft";
  if (item.starts_at && new Date(item.starts_at).getTime() > now) return "upcoming";
  return "live";
}

/** "2d 4h", "3h 12m", "8m" until `iso`. */
export function timeLeft(iso: string, now: number): string {
  const minutes = Math.max(0, Math.floor((new Date(iso).getTime() - now) / 60_000));
  const d = Math.floor(minutes / 1440);
  const h = Math.floor((minutes % 1440) / 60);
  const m = minutes % 60;
  if (d) return `${d}d ${h}h`;
  if (h) return `${h}h ${m}m`;
  return `${m}m`;
}

// --- Campaigns (price lists) ---

export type Discount = { type: "percentage" | "amount"; value: number };
export type Scope = { brand_ids: string[]; category_ids: string[]; product_ids: string[] };
export type CampaignMeta = Scope & Discount & { include_below_margin?: boolean };

export type PriceList = {
  id: string;
  title: string;
  description?: string | null;
  type?: string | null;
  status?: string | null;
  starts_at?: string | null;
  ends_at?: string | null;
  updated_at?: string | null;
  created_at?: string | null;
  rules_count?: number | null;
  /** Medusa's answer: `{"customer.groups.id": [...]}` for a customer group's list. */
  rules?: Record<string, unknown> | null;
  price_list_rules?: unknown[] | null;
  metadata?: Record<string, unknown> | null;
};

/** The campaign saved on a price list (its metadata), or null for a list made elsewhere. */
export function campaignOf(list: PriceList): CampaignMeta | null {
  // The API returns it only to roles that can use campaigns (backend rbac/guard.ts COST_FIELDS).
  const raw = list.metadata?.price_campaign as Partial<CampaignMeta> | undefined;
  if (!raw || (raw.type !== "percentage" && raw.type !== "amount")) return null;
  if (!Number.isInteger(raw.value)) return null;
  const ids = (v: unknown) => (Array.isArray(v) ? v.filter((x) => typeof x === "string") : []);
  return {
    type: raw.type,
    value: raw.value!,
    brand_ids: ids(raw.brand_ids),
    category_ids: ids(raw.category_ids),
    product_ids: ids(raw.product_ids),
    include_below_margin: raw.include_below_margin === true,
  };
}

export const isFlashList = (list: PriceList) => list.metadata?.flash_deal === true;
/** The shop's bulk prices live in one sale list too (lib/quantity-prices.ts): never a campaign. */
export const isBulkList = (list: PriceList) => list.metadata?.bulk_pricing === true;

/**
 * A list this screen shows (and the API lets a campaign fill): a Sale list for every shopper.
 * Never the shop's bulk prices, one product's own sale, a customer group's prices (rules), or an
 * override.
 */
export const isSaleForEveryone = (list: PriceList) =>
  list.type === "sale" &&
  !isBulkList(list) &&
  // One product's own sale: changed on the product screen (issue 2390).
  !list.metadata?.single_sale &&
  !Object.keys(list.rules ?? {}).length &&
  !(list.price_list_rules ?? []).length &&
  !Number(list.rules_count ?? 0);

export type CampaignDraft = {
  title: string;
  active: boolean;
  starts: string; // datetime-local, Dhaka
  ends: string;
  discount: { type: Discount["type"]; value: string };
  scope: Scope;
  flash: boolean;
  /** One deal quantity for every product; "" = no limit. */
  quantity: string;
};

export type CampaignErrors = Partial<
  Record<"title" | "starts" | "ends" | "value" | "scope" | "quantity", string>
>;

export type CampaignCheckTexts = {
  title: string;
  date: string;
  order: string;
  flashDates: string;
  percent: string;
  amount: string;
  scope: string;
  quantity: string;
};

/** Whole numbers only, as the API takes them. */
const whole = (text: string) => (/^\d{1,9}$/.test(text.trim()) ? Number(text.trim()) : null);

/** The discount as the API takes it, or null while it is not a valid one. */
export function parseDiscount(d: CampaignDraft["discount"]): Discount | null {
  const n = whole(d.value);
  if (n === null || n < 1) return null;
  if (d.type === "percentage" && n > 90) return null;
  return { type: d.type, value: n };
}

export function checkCampaign(draft: CampaignDraft, T: CampaignCheckTexts): CampaignErrors {
  const e: CampaignErrors = {};
  if (!draft.title.trim()) e.title = T.title;
  const starts = draft.starts ? fromDhakaInput(draft.starts) : null;
  const ends = draft.ends ? fromDhakaInput(draft.ends) : null;
  if (draft.starts && !starts) e.starts = T.date;
  if (draft.ends && !ends) e.ends = T.date;
  if (starts && ends && starts >= ends) e.ends = T.order;
  if (draft.flash && (!draft.starts || !draft.ends)) e.ends ??= T.flashDates;
  if (!parseDiscount(draft.discount)) {
    e.value = draft.discount.type === "percentage" ? T.percent : T.amount;
  }
  const s = draft.scope;
  if (!s.brand_ids.length && !s.category_ids.length && !s.product_ids.length) e.scope = T.scope;
  if (draft.flash && draft.quantity.trim()) {
    const q = whole(draft.quantity);
    if (q === null || q < 1) e.quantity = T.quantity;
  }
  return e;
}

/**
 * The body of POST /admin/price-lists(/:id): the list's own fields. `active` is the status to
 * write now (switching on is the last step of a save, see campaignSteps).
 */
export function listBody(draft: CampaignDraft, active = draft.active) {
  return {
    title: draft.title.trim(),
    // Medusa requires a description; the shop shows neither.
    description: draft.title.trim(),
    status: active ? "active" : "draft",
    starts_at: draft.starts ? fromDhakaInput(draft.starts) : null,
    ends_at: draft.ends ? fromDhakaInput(draft.ends) : null,
  };
}

/** The body of POST /admin/price-campaigns/preview and the `campaign` of the fill. */
export function scopeBody(draft: CampaignDraft): (Scope & Discount) | null {
  const discount = parseDiscount(draft.discount);
  return discount ? { ...draft.scope, ...discount } : null;
}

export const emptyCampaign = (): CampaignDraft => ({
  title: "",
  active: true,
  starts: "",
  ends: "",
  discount: { type: "percentage", value: "" },
  scope: { brand_ids: [], category_ids: [], product_ids: [] },
  flash: false,
  quantity: "",
});

/**
 * The one quantity the form shows for the products' deal quantities: "" for no limit. `mixed`
 * when they differ (or some have one and some not): the form then shows "" and sends nothing
 * unless staff type one, so saving never drops the caps set per product.
 */
export function flashQuantity(quantities: readonly (number | null)[]): {
  value: string;
  mixed: boolean;
} {
  const kinds = [...new Set(quantities.map((q) => q ?? "none"))];
  if (!kinds.length || (kinds.length === 1 && kinds[0] === "none")) {
    return { value: "", mixed: false };
  }
  if (kinds.length === 1) return { value: String(kinds[0]), mixed: false };
  return { value: "", mixed: true };
}

export function draftOfList(
  list: PriceList,
  flash: { enabled: boolean; quantities: readonly (number | null)[] } | null,
): CampaignDraft {
  const c = campaignOf(list);
  return {
    title: list.title,
    active: list.status === "active",
    starts: toDhakaInput(list.starts_at),
    ends: toDhakaInput(list.ends_at),
    discount: { type: c?.type ?? "percentage", value: c ? String(c.value) : "" },
    scope: {
      brand_ids: c?.brand_ids ?? [],
      category_ids: c?.category_ids ?? [],
      product_ids: c?.product_ids ?? [],
    },
    flash: flash?.enabled ?? false,
    quantity: flashQuantity(flash?.quantities ?? []).value,
  };
}

/**
 * Whether a save must fill the list again (replace its prices): a new or still empty campaign, or
 * another scope, discount or below-margin choice. Otherwise the fill is skipped, so a change of
 * name or dates never drops the products the Owner included below the margin.
 */
export function needsFill(
  saved: CampaignMeta | null,
  draft: CampaignDraft,
  includeBelowMargin: boolean,
): boolean {
  const body = scopeBody(draft);
  if (!saved || !body) return true;
  const same = (a: readonly string[], b: readonly string[]) =>
    a.length === b.length && a.every((x, i) => x === b[i]);
  return !(
    same(saved.brand_ids, body.brand_ids) &&
    same(saved.category_ids, body.category_ids) &&
    same(saved.product_ids, body.product_ids) &&
    saved.type === body.type &&
    saved.value === body.value &&
    (saved.include_below_margin === true) === includeBelowMargin
  );
}

export type CampaignStep = "create" | "fields" | "fill" | "flash" | "on";

/**
 * The order of a campaign's writes, so the shop never sells at a price or dates staff did not
 * confirm: a new list is made switched off; a running campaign that gets new prices is switched
 * off first (with its new name and dates), filled, and switched on again last; switching off
 * never waits for the fill. The flash deal comes after the prices.
 */
export function campaignSteps(o: {
  /** No list yet (a failed first save keeps the list it made: then false). */
  isNew: boolean;
  wasActive: boolean;
  active: boolean;
  /** Name or dates changed (or the list made by a failed first save). */
  fields: boolean;
  fill: boolean;
  flash: boolean;
}): CampaignStep[] {
  const then = (...steps: (CampaignStep | false)[]) =>
    steps.filter((x): x is CampaignStep => x !== false);
  if (o.isNew) return then("create", o.fill && "fill", o.flash && "flash", o.active && "on");
  // Running and switched off, or running and new prices: off first, with the other fields.
  if (o.wasActive && (!o.active || o.fill)) {
    return then("fields", o.fill && "fill", o.flash && "flash", o.active && "on");
  }
  return then(
    o.fill && "fill",
    o.fields && "fields",
    o.flash && "flash",
    o.active && !o.wasActive && "on",
  );
}

/**
 * Whether shoppers get (or will get, once it starts) the list's prices: switched on and not
 * ended. An ended campaign keeps status active: a new end date puts it back on sale.
 */
export const sells = (list: { status?: string | null; ends_at?: string | null }, now: number) =>
  list.status === "active" && (!list.ends_at || new Date(list.ends_at).getTime() > now);

/** Whether the campaign as typed would sell: on, and its end (if any) still to come. */
export function willSell(draft: CampaignDraft, now: number) {
  const ends = draft.ends ? fromDhakaInput(draft.ends) : null;
  return draft.active && (!ends || new Date(ends).getTime() > now);
}

/** Sorted keys at every depth: two equal values give one text. */
export function canonical(value: unknown): string {
  return JSON.stringify(value, (_k, v: unknown) =>
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([x], [y]) => x.localeCompare(y)))
      : v,
  );
}

/**
 * What staff (here or elsewhere) edit on a campaign's list, field by field: compared to find a
 * change made elsewhere. Not `updated_at`: the shop's own sold-out check changes prices and kept
 * prices.
 */
export function editedFields(list: PriceList): Record<string, string> {
  const meta = list.metadata ?? {};
  const fields: Record<string, unknown> = {
    title: list.title,
    status: list.status ?? null,
    starts_at: list.starts_at ?? null,
    ends_at: list.ends_at ?? null,
    type: list.type ?? null,
    rules: list.rules ?? null,
    price_campaign: meta.price_campaign ?? null,
    flash_deal: meta.flash_deal ?? null,
    flash_quantities: meta.flash_quantities ?? null,
    bulk_pricing: meta.bulk_pricing ?? null,
    single_sale: meta.single_sale ?? null,
  };
  return Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, canonical(v)]));
}

export const editedKey = (list: PriceList) => canonical(editedFields(list));

/** What a save sent, field by field (as `editedFields` names them); `*`: any value is its own. */
export type SentFields = Record<string, unknown[] | "*">;

/**
 * Fields of `after` that are neither what the page knew (`before`) nor what its own save sent:
 * someone else changed them. Empty: every change is this page's own.
 */
export function foreignChanges(before: PriceList, after: PriceList, sent: SentFields): string[] {
  const was = editedFields(before);
  const now = editedFields(after);
  return Object.keys(now).filter((k) => {
    if (now[k] === was[k]) return false;
    const mine = sent[k];
    if (mine === "*") return false;
    return !(mine ?? []).some((v) => canonical(v) === now[k]);
  });
}

/**
 * Only the name and dates staff changed, so a save never writes back what someone else changed
 * meanwhile (another tab switched it off, for example). The status is not here: it is written
 * only when a save pauses the campaign or switches it on.
 */
export function changedListFields(initial: CampaignDraft, draft: CampaignDraft) {
  const body: Record<string, string | null> = {};
  if (draft.title.trim() !== initial.title.trim()) {
    body.title = draft.title.trim();
    // Medusa requires a description; the shop shows neither.
    body.description = draft.title.trim();
  }
  if (draft.starts !== initial.starts) {
    body.starts_at = draft.starts ? fromDhakaInput(draft.starts) : null;
  }
  if (draft.ends !== initial.ends) body.ends_at = draft.ends ? fromDhakaInput(draft.ends) : null;
  return body;
}

/** What the preview and the fill answer (apps/backend/src/lib/price-campaign.ts). */
export type CampaignAnswer = {
  products: number;
  variants: number;
  lines: { product_id: string; variant_id: string; title: string; price: number; sale: number }[];
  lines_cut: boolean;
  skipped: Record<"call_for_price" | "no_price" | "too_big" | "sold_out" | "below_margin", number>;
  below_margin_products?: { product_id: string; title: string }[];
  lowest_margin_pct?: number | null;
  not_checked?: number;
};

// --- Flash deals ---

export type FlashProduct = {
  id: string;
  title: string;
  quantity: number | null;
  claimed: number | null;
  sold_out: boolean;
  cap_blocked: boolean;
};

/** Claimed out of the quantity, over the products that have one; null when none has. */
export function claimedTotal(products: readonly FlashProduct[]) {
  const capped = products.filter((p) => p.quantity !== null);
  if (!capped.length) return null;
  return {
    claimed: capped.reduce((n, p) => n + (p.claimed ?? 0), 0),
    quantity: capped.reduce((n, p) => n + p.quantity!, 0),
  };
}

// --- Coupons (Medusa promotions) ---

/** The cart amount rule of the "Minimum order" card (backend lib/coupon.ts). */
export const MIN_SPEND_ATTRIBUTE = "original_item_total";

export type Promotion = {
  id: string;
  code: string;
  status: string;
  is_automatic?: boolean | null;
  type?: string | null;
  application_method?: {
    type?: string | null;
    value?: number | string | null;
    target_type?: string | null;
    max_quantity?: number | null;
  } | null;
  rules?: { id: string; attribute?: string; operator?: string; values?: { value?: string }[] }[];
  campaign?: {
    id: string;
    name?: string;
    starts_at?: string | null;
    ends_at?: string | null;
    budget?: { limit?: number | null } | null;
  } | null;
  limit?: number | null;
  metadata?: Record<string, unknown> | null;
};

/** A coupon this screen can edit: a code, the whole order, % or ৳ off, no extra conditions. */
export function isSimpleCoupon(p: Promotion): boolean {
  const m = p.application_method;
  const others = (p.rules ?? []).filter((r) => r.attribute !== MIN_SPEND_ATTRIBUTE);
  return (
    !p.is_automatic &&
    p.type === "standard" &&
    m?.target_type === "order" &&
    (m.type === "percentage" || m.type === "fixed") &&
    others.length === 0 &&
    // A usage limit or a budget is not shown here (chapter 6: none for now): old admin.
    (p.limit ?? null) === null &&
    (p.campaign?.budget?.limit ?? null) === null &&
    !p.campaign?.budget
  );
}

export function minimumOf(p: Promotion): number | null {
  const rule = (p.rules ?? []).find((r) => r.attribute === MIN_SPEND_ATTRIBUTE);
  const n = Number(rule?.values?.[0]?.value);
  return Number.isFinite(n) && n > 0 ? n : null;
}

export function couponState(p: Promotion, now: number): RunState {
  // Medusa: draft, active, inactive. Inactive reads as switched off, like draft.
  return runState(
    { status: p.status, starts_at: p.campaign?.starts_at, ends_at: p.campaign?.ends_at },
    now,
  );
}

export type CouponDraft = {
  code: string;
  type: "percentage" | "fixed";
  value: string;
  minimum: string;
  starts: string;
  ends: string;
  status: "draft" | "active" | "inactive";
  offersPage: boolean;
};

export type CouponErrors = Partial<
  Record<"code" | "value" | "minimum" | "starts" | "ends", string>
>;
export type CouponCheckTexts = {
  code: string;
  percent: string;
  amount: string;
  minimumNeeded: string;
  minimumLow: string;
  minimum: string;
  date: string;
  order: string;
};

export const CODE = /^[A-Z0-9][A-Z0-9_-]{2,29}$/;

export function checkCoupon(d: CouponDraft, T: CouponCheckTexts): CouponErrors {
  const e: CouponErrors = {};
  if (!CODE.test(d.code.trim())) e.code = T.code;
  const value = whole(d.value);
  if (d.type === "percentage" && (value === null || value < 1 || value > 90)) e.value = T.percent;
  if (d.type === "fixed" && (value === null || value < 1)) e.value = T.amount;
  const minimum = d.minimum.trim() ? whole(d.minimum) : null;
  if (d.minimum.trim() && (minimum === null || minimum < 1)) e.minimum = T.minimum;
  // Chapter 6: an amount off always needs a minimum order well above the discount.
  else if (d.type === "fixed" && value !== null && !e.value) {
    if (minimum === null) e.minimum = T.minimumNeeded;
    else if (minimum < value * 2) e.minimum = T.minimumLow;
  }
  const starts = d.starts ? fromDhakaInput(d.starts) : null;
  const ends = d.ends ? fromDhakaInput(d.ends) : null;
  if (d.starts && !starts) e.starts = T.date;
  if (d.ends && !ends) e.ends = T.date;
  if (starts && ends && starts >= ends) e.ends = T.order;
  return e;
}

export const emptyCoupon = (): CouponDraft => ({
  code: "",
  type: "percentage",
  value: "",
  minimum: "",
  starts: "",
  ends: "",
  status: "draft",
  offersPage: false,
});

export function draftOfCoupon(p: Promotion): CouponDraft {
  const min = minimumOf(p);
  return {
    code: p.code,
    type: p.application_method?.type === "fixed" ? "fixed" : "percentage",
    value: String(p.application_method?.value ?? ""),
    minimum: min === null ? "" : String(min),
    starts: toDhakaInput(p.campaign?.starts_at),
    ends: toDhakaInput(p.campaign?.ends_at),
    status: p.status === "active" ? "active" : p.status === "inactive" ? "inactive" : "draft",
    offersPage: p.metadata?.show_on_offers === true,
  };
}

/** The minimum-order rules as this screen does not show them: how they compare, and with how much. */
const minimumShape = (p: Promotion) =>
  (p.rules ?? [])
    .filter((r) => r.attribute === MIN_SPEND_ATTRIBUTE)
    .map((r) => `${r.operator}:${(r.values ?? []).length}`)
    .sort()
    .join();
/** As a save of this screen leaves them (`minimumBatch`). */
const savedShape = (d: CouponDraft) => (d.minimum.trim() ? "gte:1" : "");

/** What the form edits, as the server answers it once saved ("010" comes back as "10"). */
const asSaved = (d: CouponDraft): CouponDraft => ({
  ...d,
  code: d.code.trim(),
  value: String(Number(d.value)),
  minimum: d.minimum.trim() ? String(Number(d.minimum)) : "",
});

/**
 * Whether someone else changed the coupon since this page read it (issue 2449): something this
 * screen edits, its campaign, or conditions it does not show, is neither as it was nor as a save
 * of this page (`sent`, the forms it sent so far) left it. Not `updated_at`: this page's own save,
 * stopped part way, moves that too.
 */
export function couponChangedElsewhere(
  before: Promotion,
  after: Promotion,
  sent: readonly CouponDraft[],
): boolean {
  if (isSimpleCoupon(before) !== isSimpleCoupon(after)) return true;
  const campaign = after.campaign?.id ?? null;
  if (campaign !== (before.campaign?.id ?? null)) {
    // A save of this page makes a campaign for the dates of a coupon without one.
    const own = before.campaign ? false : sent.some((d) => d.starts || d.ends);
    if (!own) return true;
  }
  const shape = minimumShape(after);
  if (shape !== minimumShape(before) && !sent.some((d) => savedShape(d) === shape)) return true;
  const was = draftOfCoupon(before);
  const now = draftOfCoupon(after);
  const mine = sent.map(asSaved);
  return (Object.keys(now) as (keyof CouponDraft)[]).some(
    (k) => now[k] !== was[k] && !mine.some((d) => d[k] === now[k]),
  );
}

/**
 * An identifier for the campaign of a coupon's dates: the code and a few random letters
 * ("eid10-k3x9q2"). Medusa takes each one once, also after the coupon is deleted or when a save
 * stopped before the campaign was linked. Staff see the campaign's name, which is the code.
 */
export const campaignIdentifier = (code: string) =>
  `${code.trim().toLowerCase()}-${Math.random().toString(36).slice(2, 8).padEnd(6, "0")}`;

/** Whether a 400 of Medusa says that the coupon's code is taken, not anything else. */
export const isCodeTaken = (detail: string | null) =>
  /^Promotion with code\b.*already exists/i.test(detail ?? "");

/**
 * POST /admin/promotions for a new coupon. No usage limit (chapter 6, "not yet"): the body never
 * has one. Dates come as a campaign of its own, as the old admin's "New Campaign".
 */
export function newCouponBody(d: CouponDraft, currency: string) {
  const starts = d.starts ? fromDhakaInput(d.starts) : null;
  const ends = d.ends ? fromDhakaInput(d.ends) : null;
  return {
    code: d.code.trim(),
    type: "standard",
    status: d.status,
    is_automatic: false,
    application_method: {
      type: d.type,
      target_type: "order",
      allocation: "across",
      value: Number(d.value),
      currency_code: currency,
    },
    ...(starts || ends
      ? {
          campaign: {
            name: d.code.trim(),
            campaign_identifier: campaignIdentifier(d.code),
            starts_at: starts,
            ends_at: ends,
          },
        }
      : {}),
    metadata: { show_on_offers: d.offersPage },
  };
}

/** The minimum-order rule change (rules/batch), or null when it stays as it is. */
export function minimumBatch(p: Promotion | null, minimum: string) {
  const rule = (p?.rules ?? []).find((r) => r.attribute === MIN_SPEND_ATTRIBUTE);
  const before = p ? minimumOf(p) : null;
  const after = minimum.trim() ? Number(minimum.trim()) : null;
  if (before === after) return null;
  if (after === null) return rule ? { delete: [rule.id] } : null;
  const values = [String(after)];
  return rule
    ? { update: [{ id: rule.id, operator: "gte", values }] }
    : { create: [{ attribute: MIN_SPEND_ATTRIBUTE, operator: "gte", values }] };
}

const HOST = /^[a-z0-9.-]+$/;

/** A price list or promotion in the Medusa admin, at admin.<domain> during the switch-over. */
export function oldAdminLink(
  storeHost: string,
  kind: "price-lists" | "promotions",
  id: string,
): string | null {
  if (!HOST.test(storeHost) || storeHost.includes("..")) return null;
  return `https://admin.${storeHost}/app/${kind}/${encodeURIComponent(id)}`;
}

/** What the screens draw for a role. The Owner role has every right (backend lib/rbac/guard.ts). */
export function promotionRights(staff: { role: string; permissions: readonly string[] }) {
  const owner = staff.role === "owner";
  const has = (k: string) => owner || staff.permissions.includes(k);
  // Campaigns need cost.view too, as on the API.
  const cost = has("cost.view");
  return {
    view: has("prices.view") && cost,
    edit: has("prices.edit") && cost,
    owner,
    cost,
  };
}

/** Category options labelled with their path ("Security › Cameras"), in tree order. */
export function categoryOptions(
  list: readonly { id: string; name: string; parent_category_id: string | null }[],
): { value: string; label: string }[] {
  const byId = new Map(list.map((c) => [c.id, c]));
  const path = (id: string, seen = new Set<string>()): string[] => {
    const c = byId.get(id);
    if (!c || seen.has(id)) return [];
    seen.add(id);
    return [...(c.parent_category_id ? path(c.parent_category_id, seen) : []), c.name];
  };
  return list
    .map((c) => ({ value: c.id, label: path(c.id).join(" › ") }))
    .sort((a, b) => a.label.localeCompare(b.label, "en", { sensitivity: "base" }));
}
