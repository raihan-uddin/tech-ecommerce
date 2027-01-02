import type { MedusaNextFunction, MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import type { TypedPrices } from "../order-price-guard";
import { LIST_DEPTH_CAP, requestPath } from "../rbac/guard";
import { matches, paramsOf } from "../rbac/route-table";
import { categoryTree, placesUnder } from "../category-move";
import { auditActor } from "./actor";
import { auditRowsWithRetry, recordAuditWithRetry, type AuditInput } from "./record";

/**
 * Audit for core Medusa admin writes (#294). Every non-GET /admin/* request that succeeds gets
 * an entry when the handler produces its response (not on "finish", which a dropped connection
 * never fires: security review H1). Fail-open: retried, then a minimal entry, then an alert.
 *
 * Routes that change prices, stock, order/payment status or tax take a **before → after**
 * snapshot (SNAPSHOTS, read before the handler runs). Customer and draft-order routes, and any
 * body with personal-data keys, record only the names of the changed fields (product-owner
 * decision M5, #663 A2). Any other write records its validated body.
 * Paths are normalised and matched exactly as the RBAC guard does (shared helpers).
 */

type Ctx = { params: Record<string, string>; body: unknown; path: string };

type Snapshot = {
  path: string;
  entity_type: string;
  action: (ctx: Ctx) => string;
  entityId: (ctx: Ctx) => string | null;
  read: (container: MedusaContainer, ctx: Ctx) => Promise<unknown>;
  /** No entry when nothing of what is read changed. */
  onlyChanges?: boolean;
  /** Also keep the (masked, size-capped) request body in `after`, for batch writes. */
  withRequest?: boolean;
  /** A batch of several records: one entry for each, so each record's own log has it (#2443). */
  each?: Each;
};
type Each = {
  /** The ids in the body of records that are there, read before the change. */
  known: (container: MedusaContainer, body: unknown) => Promise<string[]>;
  /** An entry of its own only for those: what is sent never becomes an `entity_id`. */
  parts: (ctx: Ctx, before: State, after: State, known: Set<string>) => Part[];
};
type State = Record<string, unknown>;
type Part = { entity_id: string | null; before: State; state: State; request: unknown };

const query = (c: MedusaContainer) => c.resolve(ContainerRegistrationKeys.QUERY);
const arr = (v: unknown): Record<string, unknown>[] =>
  Array.isArray(v)
    ? (v.filter((x) => x && typeof x === "object") as Record<string, unknown>[])
    : [];
const str = (v: unknown) => (typeof v === "string" ? v : null);
const strs = (v: unknown) =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
const pick = (from: State, keys: string[]) =>
  Object.fromEntries(keys.map((k) => [k, from[k] ?? null]));
/** The rows by what they are about, in the order they came. */
function grouped<T>(rows: T[], by: (row: T) => string | null) {
  const out = new Map<string, T[]>();
  for (const row of rows) {
    const key = by(row);
    if (key) out.set(key, [...(out.get(key) ?? []), row]);
  }
  return out;
}

async function graphOne(c: MedusaContainer, entity: string, fields: string[], id: string) {
  const { data } = await query(c).graph({ entity, fields, filters: { id } });
  return data[0] ?? null;
}

/** Whether a variant's stock is counted, and by which stock items (issue 2317). */
const COUNTING = ["manage_inventory", "inventory_items.inventory_item_id"];

/** Prices of these variants (and the fields in `more`), keyed by variant id. */
async function variantPrices(c: MedusaContainer, ids: string[], more: string[] = []) {
  if (!ids.length) return {};
  const { data } = await query(c).graph({
    entity: "product_variant",
    fields: ["id", "sku", "prices.amount", "prices.currency_code", ...more],
    filters: { id: ids },
  });
  return Object.fromEntries((data as { id: string }[]).map((v) => [v.id, v]));
}

/** Products of a batch whose update sets a status (issue 2416). */
const statusUpdates = (body: unknown) =>
  arr((body as State | null)?.update).flatMap((p) =>
    str(p.id) && "status" in p ? [p.id as string] : [],
  );

/** The status of these products, keyed by product id (beside variant ids in one state). */
async function productStatuses(c: MedusaContainer, ids: string[]) {
  if (!ids.length) return {};
  const { data } = await query(c).graph({
    entity: "product",
    fields: ["id", "status"],
    filters: { id: ids },
  });
  return Object.fromEntries(
    (data as { id: string; status: string }[]).map((p) => [p.id, { status: p.status }]),
  );
}

/** Inventory levels for these `item:location` pairs, keyed by the pair: one query (A3). */
export async function levels(c: MedusaContainer, pairs: [string, string][]) {
  if (!pairs.length) return {};
  const { data } = await query(c).graph({
    entity: "inventory_level",
    fields: [
      "inventory_item_id",
      "location_id",
      "stocked_quantity",
      "reserved_quantity",
      "incoming_quantity",
    ],
    filters: {
      inventory_item_id: [...new Set(pairs.map((p) => p[0]))],
      location_id: [...new Set(pairs.map((p) => p[1]))],
    },
  });
  const byPair = new Map(
    (data as Record<string, unknown>[]).map(
      ({ inventory_item_id, location_id, ...rest }) =>
        [`${inventory_item_id}:${location_id}`, rest] as const,
    ),
  );
  return Object.fromEntries(pairs.map(([i, l]) => [`${i}:${l}`, byPair.get(`${i}:${l}`) ?? null]));
}

/** `item:location` pairs named in an inventory batch body (create and update entries). */
function levelPairs(body: unknown, itemId?: string): [string, string][] {
  const b = (body ?? {}) as Record<string, unknown>;
  return [...arr(b.create), ...arr(b.update)].flatMap((e) => {
    const item = str(e.inventory_item_id) ?? itemId ?? null;
    const loc = str(e.location_id);
    return item && loc ? [[item, loc] as [string, string]] : [];
  });
}

async function levelsById(c: MedusaContainer, ids: string[]) {
  if (!ids.length) return [];
  const { data } = await query(c).graph({
    entity: "inventory_level",
    fields: ["id", "inventory_item_id", "location_id"],
    filters: { id: [...new Set(ids)] },
  });
  return data as { id: string; inventory_item_id: string; location_id: string }[];
}

/** The levels an inventory batch creates, changes and removes (those are named by their own id). */
async function batchLevels(c: MedusaContainer, body: unknown, itemId?: string) {
  const removed = (await levelsById(c, strs((body as State | null)?.delete))).map(
    (l) => [l.inventory_item_id, l.location_id] as [string, string],
  );
  return levels(c, [...levelPairs(body, itemId), ...removed]);
}

/** The records among `ids` that are there, each once. */
async function existing(c: MedusaContainer, entity: string, ids: (string | null)[]) {
  const asked = [...new Set(ids.filter((id) => id !== null))];
  if (!asked.length) return [];
  const { data } = await query(c).graph({ entity, fields: ["id"], filters: { id: asked } });
  return (data as { id: string }[]).map((r) => r.id);
}
/** Only what has something in it. */
const filled = (v: Record<string, unknown[]>) =>
  Object.fromEntries(Object.entries(v).filter(([, rows]) => rows.length));
/** Everything sent that is not about a record that was there: one entry, however much it is. */
const restOf = (request: Record<string, unknown[]>): Part[] =>
  Object.keys(filled(request)).length
    ? [{ entity_id: null, before: {}, state: {}, request: filled(request) }]
    : [];

/** One part per stock item. A level that is removed has no state after it. */
const stockParts: Each = {
  known: async (c, body) => {
    const items = await existing(
      c,
      "inventory_item",
      levelPairs(body).map(([item]) => item),
    );
    const removed = await levelsById(c, strs((body as State | null)?.delete));
    return [...items, ...removed.flatMap((l) => [l.id, l.inventory_item_id])];
  },
  parts: ({ body }, before, after, known) => {
    const b = (body ?? {}) as State;
    const pairs = [...new Set([...Object.keys(before), ...Object.keys(after)])];
    const itemOf = (pair: string) => pair.split(":")[0]!;
    const rows = (v: unknown, item: string) => arr(v).filter((r) => r.inventory_item_id === item);
    const strange = (r: State) => !known.has(r.inventory_item_id as string);
    return [
      ...[...grouped(pairs, itemOf)]
        .filter(([item]) => known.has(item))
        .map(([item, own]) => ({
          entity_id: item,
          before: pick(before, own),
          state: pick(after, own),
          request: filled({ create: rows(b.create, item), update: rows(b.update, item) }),
        })),
      ...restOf({
        create: arr(b.create).filter(strange),
        update: arr(b.update).filter(strange),
        delete: strs(b.delete).filter((id) => !known.has(id)),
      }),
    ];
  },
};

/** One part per product that is changed or deleted; new ones have no id yet: they are in the rest. */
const productParts: Each = {
  known: (c, body) => {
    const b = (body ?? {}) as State;
    return existing(c, "product", [...arr(b.update).map((p) => str(p.id)), ...strs(b.delete)]);
  },
  parts: ({ body }, before, after, known) => {
    const b = (body ?? {}) as State;
    const updates = grouped(arr(b.update), (p) => str(p.id));
    const deleted = new Set(strs(b.delete));
    return [
      ...[...known].map((id) => {
        const update = updates.get(id) ?? [];
        const variants = update.flatMap((p) => arr(p.variants).flatMap((v) => str(v.id) ?? []));
        // The product's own status, when the update sets one (issue 2416).
        const keys = update.some((p) => "status" in p) ? [...variants, id] : variants;
        return {
          entity_id: id,
          before: pick(before, keys),
          state: pick(after, keys),
          request: filled({ update, delete: deleted.has(id) ? [id] : [] }),
        };
      }),
      ...restOf({
        create: arr(b.create),
        update: arr(b.update).filter((p) => !known.has(p.id as string)),
        delete: strs(b.delete).filter((id) => !known.has(id)),
      }),
    ];
  },
};

/** /admin/orders/:id → update; /admin/orders/:id/cancel → cancel (decision 2). */
function statusVerb({ path, params }: Ctx) {
  const segs = path.split("/").filter(Boolean);
  return (segs[segs.indexOf(params.id!) + 1] ?? "update").toLowerCase();
}

/** Path segments after /admin/<resource>/ that are not ids. */
const LITERAL = new Set(["export", "batch", "import", "imports", "location-levels"]);

const statusSnapshot = (path: string, entity: string, fields: string[]): Snapshot => ({
  path,
  entity_type: entity,
  action: (ctx) => `${entity}.${statusVerb(ctx)}`,
  entityId: ({ params }) => params.id!,
  read: (c, { params }) => graphOne(c, entity, fields, params.id!),
});

const priceListSnapshot = (path: string): Snapshot => ({
  path,
  entity_type: "price_list",
  action: () => "price_list.prices",
  entityId: ({ params }) => params.id!,
  read: (c, { params }) =>
    graphOne(
      c,
      "price_list",
      ["status", "prices.id", "prices.amount", "prices.currency_code", "prices.price_set_id"],
      params.id!,
    ),
});

export const SNAPSHOTS: Snapshot[] = [
  {
    path: "/admin/inventory-items/location-levels/batch",
    entity_type: "inventory_level",
    action: () => "stock.batch",
    entityId: () => null,
    read: (c, { body }) => batchLevels(c, body),
    withRequest: true,
    each: stockParts,
  },
  {
    path: "/admin/inventory-items/:id/location-levels/batch",
    entity_type: "inventory_level",
    action: () => "stock.batch",
    entityId: ({ params }) => params.id!,
    read: (c, { body, params }) => batchLevels(c, body, params.id),
    withRequest: true,
  },
  {
    path: "/admin/inventory-items/:id/location-levels/:location_id",
    entity_type: "inventory_level",
    action: () => "stock.adjust",
    entityId: ({ params }) => `${params.id}:${params.location_id}`,
    read: async (c, { params }) =>
      (await levels(c, [[params.id!, params.location_id!]]))[
        `${params.id}:${params.location_id}`
      ] ?? null,
  },
  {
    path: "/admin/products/batch",
    entity_type: "product_variant",
    action: () => "price.batch",
    entityId: () => null,
    read: async (c, { body }) => ({
      ...(await variantPrices(
        c,
        arr((body as Record<string, unknown> | null)?.update)
          .flatMap((p) => arr(p.variants))
          .flatMap((v) => (str(v.id) ? [v.id as string] : [])),
      )),
      ...(await productStatuses(c, statusUpdates(body))),
    }),
    withRequest: true,
    each: productParts,
  },
  {
    path: "/admin/products/:id/variants/batch",
    entity_type: "product_variant",
    action: () => "price.batch",
    entityId: ({ params }) => params.id!,
    read: (c, { body }) => {
      const b = (body ?? {}) as Record<string, unknown>;
      const updated = arr(b.update).flatMap((v) => (str(v.id) ? [v.id as string] : []));
      return variantPrices(c, [...updated, ...strs(b.delete)], COUNTING);
    },
    withRequest: true,
  },
  {
    path: "/admin/products/:id/variants/:variant_id",
    entity_type: "product_variant",
    action: ({ body }) =>
      body && typeof body === "object" && "prices" in body ? "price.update" : "variant.update",
    entityId: ({ params }) => params.variant_id!,
    read: async (c, { params }) =>
      (await variantPrices(c, [params.variant_id!], COUNTING))[params.variant_id!] ?? null,
  },
  priceListSnapshot("/admin/price-lists/:id/prices/batch"),
  priceListSnapshot("/admin/price-lists/:id/products"),
  statusSnapshot("/admin/orders/:id/*", "order", [
    "status",
    "payment_status",
    "fulfillment_status",
  ]),
  statusSnapshot("/admin/payments/:id/*", "payment", ["amount", "captured_at", "canceled_at"]),
  statusSnapshot("/admin/payment-collections/:id/*", "payment_collection", [
    "status",
    "amount",
    "captured_amount",
  ]),
  {
    path: "/admin/categories/:id/move", // issue 391: where it was, and where it is
    entity_type: "product_category",
    action: () => "category.move",
    entityId: ({ params }) => params.id!,
    // `rank` is its place among its siblings, as staff see it; the stored ranks can have gaps.
    read: async (c, { params }) => {
      const tree = await categoryTree(c);
      const category = tree.find((one) => one.id === params.id);
      if (!category) return null;
      const { name, parent_category_id } = category;
      const rank = placesUnder(tree, parent_category_id ?? null).siblings.indexOf(category.id);
      return { name, parent_category_id, rank };
    },
    onlyChanges: true,
  },
  {
    path: "/admin/tax-rates/:id",
    entity_type: "tax_rate",
    action: () => "tax_rate.update",
    entityId: ({ params }) => params.id!,
    read: (c, { params }) =>
      graphOne(c, "tax_rate", ["rate", "code", "name", "is_default"], params.id!),
  },
];

/** Our routes audit inside their workflows (fail-closed); the middleware skips them. */
export const SELF_AUDITED = [
  "/admin/unsettled-payments/:id/count", // payment.counted_for_order (issue 518)
  "/admin/unsettled-payments/:id/count-by-owner", // the same (issue 1978)
  "/admin/unsettled-payments/:id/refund-sent", // payment.refund_sent_by_hand
  "/admin/unsettled-payments/:id/refunds/:refund_id/answer", // the same, or payment.refund_not_sent
  "/admin/unsettled-payments/notes/:id/count", // payment.counted_for_order, payment.unclear_settled
  "/admin/unsettled-payments/notes/:id/settle", // the entry's own action with _settled
  "/admin/users/:id/role",
  "/admin/roles/:key", // role.* in their workflows (#287)
  "/admin/roles/:key/duplicate",
  "/admin/roles/:key/mfa",
  "/admin/roles/:key/permissions",
  "/admin/roles/:key/reset",
  "/admin/users/:id/disable",
  "/admin/users/:id/enable",
  "/admin/users/:id/mfa/reset", // user.mfa_reset in its workflow (issue 289)
  "/admin/users/:id/support-access", // breakglass.start in its workflow (issue 291)
  "/admin/users/:id/support-access/end", // breakglass.end
  "/admin/users/:id/unlock", // user.unlock in its workflow (issue 288)
  "/admin/variants/:id/cost",
  "/admin/integrations/:slug", // names-only entry from update-integration-connector (#432)
  "/admin/integrations/:slug/secrets/:field", // integration.key_removed in its workflow
  "/admin/settings/:key",
  "/admin/theme/draft", // settings.theme_draft.save / discard in its workflow (issue 354)
  "/admin/theme/publish", // settings.theme.publish in publish-theme
  "/admin/theme/rollback/:version", // settings.theme.rollback in publish-theme
  "/admin/theme/preview", // settings.theme.preview in the route, before the link (issue 358)
  "/admin/theme/logo", // media.upload in the route, names and sizes only (issue 357)
  "/admin/settings/payments/logo", // media.upload in the route, names and sizes only (issue 1115)
  "/admin/demand/alerts/:id",
  "/admin/demand/requests/:id",
  "/admin/demand/leads/:id", // demand.lead.update in its workflow (issue 610)
  "/admin/demand/deletion-requests/:id", // customer.deletion_request.close (issue 223)
  "/admin/demand/tickets/:id", // demand.ticket.update in its workflow
  "/admin/quotations", // quotation.create in createStaffQuotation (issue 607)
  "/admin/quotations/:id/cancel", // quotation.cancel in cancelQuotation
  "/admin/quotations/:id/share-link", // quotation.share_link.create in newQuotationLink
  "/admin/quotations/:id/share-link/withdraw", // quotation.share_link.withdraw (issue 1786)
  "/admin/reviews/:id", // review.moderate in its workflow (issue 903)
  "/admin/questions/:id", // question.answer in its workflow
  "/admin/reviews/bulk/approve", // review.moderate per review (issue 326)
  "/admin/review-blocks", // review_block.create in its workflow
  "/admin/review-blocks/:id", // review_block.delete in its workflow
  "/admin/orders/:id/cod-call",
  "/admin/payments/:id/refund", // payment.refund, saved with the order's entry (issue 2118)
  "/admin/orders/:id/cash-collected", // payment.cash_received in recordCollected (issue 1845)
  "/admin/orders/:id/give-up-delivery", // payment.delivery_given_up in giveUpDelivery (issue 1942)
  "/admin/draft-orders/:id/payment-method", // the choice, in the route (issue 1934)
  "/admin/draft-orders/:id/convert-to-order", // the choice and the amount, in the route
  "/admin/orders/:id/advance", // payment.advance_received in recordAdvance (issue 1921)
  "/admin/orders/:id/late-cash", // payment.late_cash_received in recordLateCash (issue 1965)
  "/admin/orders/:id/joined-account", // order.left_account in moveBackToGuest (issue 2112)
  "/admin/orders/:id/notes", // order.note in its workflow (#755)
  "/admin/orders/:id/stock-short/solved", // order.stock_short_solved in its workflow (issue 2169)
  "/admin/orders/:id/use-reserved-pieces", // order.use_reserved_pieces in the same workflow
  "/admin/cod-cash", // payment.cash_received, one entry per batch (issue 499)
  "/admin/orders/:id/tracking", // order.tracking in its workflow, milestones only (issue 789)
  "/admin/orders/:id/fulfillments/:fulfillment_id/courier-booking", // courier.book, ids only
  "/admin/orders/:id/fulfillments/:fulfillment_id/courier-booking/cancel", // courier.cancel
  "/admin/orders/:id/fulfillments/:fulfillment_id/not-arrived", // order.parcel_* in its transaction (#1965)
  "/admin/returns/:id/not-coming", // order.return_not_coming in lib/replacement-return (#2003)
  "/admin/returns/:id/not-charged", // order.return_not_charged, there too
  "/admin/orders/:id/fulfillments/:fulfillment_id/events", // parcel.event_add
  "/admin/orders/:id/fulfillments/:fulfillment_id/events/:event_id", // parcel.event_withdraw
  "/admin/returns/:id/notice", // order.return_notice in lib/return-notice, never the text (#1835)
  "/admin/courier-bookings", // courier.book per parcel
  "/admin/integrations/:slug/test", // integration.test, slug and result only
  "/admin/staff/invites",
  "/admin/staff/invites/:id/link", // staff.invite_link in the route
  "/admin/brands",
  "/admin/brands/:id",
  "/admin/brands/:id/content", // brand.content.update in its workflow (#164)
  "/admin/redirects",
  "/admin/redirects/:id",
  "/admin/media", // media.upload in the route, names and sizes only (issue 808)
  "/admin/media/attach", // media.attach in the route
  "/admin/media/:id", // media.update and media.delete in the route
  "/admin/seo/indexnow", // seo.indexnow.submit_all in the route (issue 523)
  "/admin/seo/metrics/run", // seo.metrics.refresh in the route (issue 587)
  "/admin/seo/metrics/settings", // seo.metrics.settings in the route (issue 587)
  "/admin/seo/sitemaps", // seo.sitemaps.refresh in the route (issue 529)
  "/admin/seo/issues/run", // seo.issues.run in the route (issue 529)
  "/admin/products/:id/attributes",
  "/admin/categories/:id/attributes", // category.attributes.update in its workflow (#969, #1082)
  "/admin/attributes/:id", // attribute.update in its workflow (#1125)
  "/admin/spec-import", // product.attributes.update per product, in the editor's workflow (#1080)
  "/admin/products/:id/check", // product.check.flag in its workflow
  "/admin/products/:id/check/resolve", // product.check.resolve in its workflow
  "/admin/products/:id/content",
  "/admin/products/:id/details",
  "/admin/products/:id/documents", // product.documents.update in its workflow (issue 808)
  "/admin/products/:id/discontinued",
  "/admin/products/:id/stock-threshold", // product.stock_threshold.update in its workflow
  "/admin/products/:id/seo",
  "/admin/categories/:id/content",
  "/admin/filter-pages", // filter_page.create / update / delete in their workflows (#859)
  "/admin/filter-pages/:id",
  "/admin/comparisons", // comparison.create / update / delete in their workflows (#194)
  "/admin/comparisons/:id",
  "/admin/variants/:id/pricing",
  "/admin/variants/:id/shop-price", // price.update in set-variant-shop-price (issue 2311)
  "/admin/variants/:id/sale-unit", // variant.sale_unit.update in its workflow (issue 840)
  "/admin/variants/:id/quantity-prices", // price.bulk.update in its workflow
  "/admin/variants/:id/sale", // price.sale.update / price.sale.end in their workflows (#2390)
  "/admin/promotions/:id/activate", // promotions.activate in its workflow (issue 352)
  "/admin/price-lists/:id/flash-deal", // price_list.flash_deal.update in its workflow
  "/admin/price-campaigns/preview", // reads only (issue 2391)
  "/admin/price-lists/:id/campaign", // price_list.campaign.update in its workflow
  "/admin/stock-count/preview", // reads only
  "/admin/stock-count/apply", // one entry per changed level, in apply-stock-count
  "/admin/email-opt-outs", // email_opt_out.create in the route, before anything changes
  "/admin/stock-transfers", // stock.transfer in its workflow (issue 317)
  "/admin/reorder-points", // reorder_point.set / clear in its workflow (issue 316)
  "/admin/expected-restocks", // expected_restock.* in their workflows (issue 319)
  "/admin/expected-restocks/:id",
  "/admin/expected-restocks/:id/cancel",
  "/admin/expected-restocks/:id/receive",
  "/admin/customers/:id/erase", // customer.erase in lib/personal-data.ts, with the erase
  "/admin/orders/:id/erase", // the same (issue 2059)
  "/admin/customers/:id/email-recovery", // customer.email_recovery_started in the route, before anything changes
];

/**
 * Personal data: only field names reach the audit log, never values (decision M5; #663 A2).
 * Customers, draft orders (phone and showroom orders) and every order-side write (orders,
 * edits, changes, returns, claims, exchanges, fulfilments: metadata and notes; #711) always;
 * order routes with a status snapshot store that snapshot and no body. Any other body as soon as a key at any depth looks like
 * contact details, an address, a national ID or a person's name (`first_name`, `company_name`,
 * `username`; a bare `name`, as on categories, is not personal).
 */
const NAMES_ONLY = [
  "/admin/customers/*",
  "/admin/draft-orders/*",
  "/admin/orders/*",
  "/admin/order-edits/*",
  "/admin/order-changes/*",
  "/admin/returns/*",
  "/admin/claims/*",
  "/admin/exchanges/*",
  "/admin/fulfillments/*",
];
/** `nid` only as its own word (`nid`, `customer_nid`, `nid_no`), not inside `nidhi`. */
const PII_KEY =
  /email|phone|mobile|whatsapp|contact|address|national_id|(^|[^a-z])nid([^a-z]|$)|.name$/i;

/** Not recursive: bodies nest. */
function hasPiiKey(body: unknown): boolean {
  const open = [body];
  while (open.length) {
    const value = open.pop();
    if (!value || typeof value !== "object") continue;
    for (const [key, inner] of Object.entries(value)) {
      if (PII_KEY.test(key)) return true;
      open.push(inner);
    }
  }
  return false;
}

/** The request body as it may be stored: field names only for personal data. */
export function auditBody(path: string, body: unknown): unknown {
  return NAMES_ONLY.some((p) => matches(p, path)) || hasPiiKey(body)
    ? shortNames(fieldNames(body))
    : body;
}

const MAX_NAME = 100;
/** Of all names together, in JSON characters: one entry holds `MAX_STORED_JSON`. */
const MAX_NAMES = 3_000;

/** No real body has that many names, or so long: what is left out is counted. */
function shortNames(names: string[]) {
  const fields: string[] = [];
  let size = 0;
  for (const name of names) {
    const short = name.replace(/\p{Cc}/gu, " ").slice(0, MAX_NAME);
    size += JSON.stringify(short).length + 1;
    if (size > MAX_NAMES) break;
    fields.push(short);
  }
  const left = names.length - fields.length;
  return { fields, ...(left ? { fields_left_out: left } : {}) };
}

/** `orders.cancel`, `products.update`, `customers.export` … from the method and path. */
export function genericAction(method: string, path: string) {
  const segs = path.split("/").filter(Boolean).slice(1); // drop "admin"
  const resource = (segs[0] ?? "admin").toLowerCase();
  const second = segs[1];
  const literal = second !== undefined && LITERAL.has(second.toLowerCase());
  const verb =
    method === "DELETE"
      ? "delete"
      : segs.length === 1
        ? "create"
        : literal
          ? second.toLowerCase()
          : segs.length === 2
            ? "update"
            : segs[segs.length - 1]!.toLowerCase();
  return {
    action: `${resource}.${verb}`,
    entity_type: resource,
    entity_id: literal ? null : (second ?? null),
  };
}

export function findSnapshot(path: string) {
  for (const snap of SNAPSHOTS) {
    if (!matches(snap.path, path)) continue;
    const params = paramsOf(snap.path, path);
    if (params.id && LITERAL.has(params.id.toLowerCase())) continue; // e.g. /admin/orders/export
    return { snap, params };
  }
  return null;
}

/** Field names of a body, nested one level (e.g. `address.phone`). */
export function fieldNames(body: unknown): string[] {
  if (!body || typeof body !== "object") return [];
  return Object.entries(body).flatMap(([k, v]) =>
    v && typeof v === "object" && !Array.isArray(v)
      ? [k, ...Object.keys(v).map((n) => `${k}.${n}`)]
      : [k],
  );
}

export async function auditCoreWrites(
  req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
) {
  const path = requestPath(req);
  if (!path) return next(); // the guard has already refused it
  const container = req.scope;

  if (req.method === "GET") {
    // Deep paging through customers or orders (only roles with customers.export get here).
    const resource = path.toLowerCase().split("/")[2];
    if (path.split("/").length === 3 && (resource === "customers" || resource === "orders")) {
      const q = req.query as Record<string, unknown>;
      const offset = Number(q.offset ?? 0);
      const limit = Number(q.limit ?? 50);
      if (offset + limit > LIST_DEPTH_CAP) {
        void recordAuditWithRetry(container, {
          actor: auditActor(req),
          action: `${resource}.list_deep`,
          entity_type: resource,
          after: { offset, limit },
        });
      }
    }
    return next();
  }
  if (req.method === "HEAD" || req.method === "OPTIONS") return next();
  if (SELF_AUDITED.some((p) => matches(p, path))) return next();

  const found = findSnapshot(path);
  const actor = auditActor(req);
  const ctxOf = (): Ctx => ({
    params: found?.params ?? {},
    body: (req as { validatedBody?: unknown }).validatedBody ?? req.body,
    path,
  });
  // Read before the handler runs, so `before` is the state before this change.
  const before = found ? await found.snap.read(container, ctxOf()).catch(() => null) : undefined;
  const each = found?.snap.each;
  const known = each && (await each.known(container, ctxOf().body).catch(() => null));

  /** What was changed, without its values. */
  const identity = (ctx: Ctx) => ({
    actor,
    ...(found
      ? {
          action: found.snap.action(ctx),
          entity_type: found.snap.entity_type,
          entity_id: found.snap.entityId(ctx),
        }
      : genericAction(req.method, path)),
  });
  const entriesOf = async (ctx: Ctx): Promise<AuditInput[]> => {
    let input: AuditInput;
    let parts: Part[] = [];
    if (found) {
      const after = await found.snap.read(container, ctx).catch(() => null);
      // Something could not be read: one entry for the whole batch, with the whole request.
      if (each && known && before && after) {
        parts = each.parts(ctx, before as State, after as State, new Set(known));
      }
      input = {
        ...identity(ctx),
        before,
        after: found.snap.withRequest
          ? { state: after, request: auditBody(path, ctx.body) }
          : after,
      };
    } else {
      input = {
        ...identity(ctx),
        after: auditBody(path, ctx.body),
      };
    }
    // The Owner's reason for a price below the minimum margin (lib/price-margin-routes.ts): first,
    // so that a long entry never cuts it off.
    const {
      belowMarginReason: reason,
      belowMarginVariants = [],
      importedProducts,
      typedPrices,
    } = res.locals as {
      belowMarginReason?: string;
      belowMarginVariants?: string[];
      importedProducts?: Map<string, string[]>;
      typedPrices?: TypedPrices;
    };
    // The prices typed on a staff order or an order edit: no personal data.
    if (typedPrices) input.after = { ...typedPrices, ...(input.after as object | null) };
    const withReason = (after: unknown) =>
      reason ? { below_margin_reason: reason, ...(after as object | null) } : after;
    // In a save of several products: only on those it was needed for.
    const ifLow = (variants: string[], after: unknown) =>
      variants.some((id) => belowMarginVariants.includes(id)) ? withReason(after) : after;
    const entries = parts.length
      ? parts.map(({ entity_id, before, state, request }) => ({
          ...input,
          entity_id,
          before,
          after: ifLow(Object.keys(before), { state, request: auditBody(path, request) }),
        }))
      : [{ ...input, after: withReason(input.after) }];
    // A file import: the products it changes, too. What it writes comes later, in the background.
    const imported = importedProducts
      ? await existing(container, "product", [...importedProducts.keys()]).catch(() => [])
      : [];
    for (const entity_id of imported) {
      // `{}`, not null: without `cost.view` all of them must read the same.
      entries.push({ ...input, entity_id, after: ifLow(importedProducts!.get(entity_id)!, {}) });
    }
    return entries;
  };
  const record = async (onRetry: () => void) => {
    const ctx = ctxOf();
    // The change has happened: if its entry cannot be made, one without the values says so.
    const entries = await entriesOf(ctx).catch((err: Error) => {
      container
        .resolve(ContainerRegistrationKeys.LOGGER)
        .warn(`[audit] entry without its values: error=${err.name}`);
      return [{ ...identity(ctx), after: { _unstorable: true } }];
    });
    const [only] = entries;
    if (
      found?.snap.onlyChanges &&
      only &&
      "before" in only &&
      only.before &&
      JSON.stringify(only.before) === JSON.stringify(only.after)
    ) {
      return;
    }
    await auditRowsWithRetry(container, entries, undefined, onRetry);
  };

  // Fire once, when the handler sends its response (also if the client has gone away).
  let fired = false;
  const end = res.end.bind(res) as (...args: unknown[]) => MedusaResponse;
  res.end = ((...args: unknown[]) => {
    if (!fired) {
      fired = true;
      // Kept for holdStockLock, which releases the stock lock once "after" has been read and the
      // entry was tried once: the retries (6 s and more) run without the lock (issue 1726).
      // Not before that first try: an entry gets its place and time when it is written, so a later
      // change of the same stock could get the earlier place.
      if (res.statusCode < 400) {
        (res.locals as { auditWritten?: unknown }).auditWritten = new Promise<void>((done) => {
          void record(done).finally(done);
        });
      }
    }
    return end(...args);
  }) as typeof res.end;
  next();
}
