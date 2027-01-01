import type { MedusaNextFunction, MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { packageOf } from "./builder/cart-line";
import { orderInstallations } from "./order-installation";
import { realOrderNumber } from "./order-number";
import { publicSessionData } from "./payments/session-data";
import { publicProductMetadata } from "./product-privacy";
import { STOCK_SHORT, STOCK_SHORT_SOLVED } from "./stock-short";

/**
 * A value as JSON would send it: Medusa's big numbers become numbers and dates their text. An
 * object that writes its own JSON is filtered on what it writes, so it cannot skip a filter.
 */
const asSent = (v: unknown): unknown =>
  typeof (v as { toJSON?: unknown } | null | undefined)?.toJSON === "function"
    ? (v as { toJSON: () => unknown }).toJSON()
    : v;

/**
 * Order metadata keys a customer may see in Store API responses. Staff notes (`cod_call`) and
 * anything added later stay private by default: every other `metadata` key is removed.
 * `courier` is the courier name on a fulfilment (tracking); `pickup_ready` keeps only `at`, so no
 * staff id or email leaves the API; `sale_unit` is how an order line was sold (metre or piece);
 * `tracking` keeps when the order was packed and the ETA, without the staff ids; "out for delivery"
 * is only in the tracking answer, which works it out from the parcels (issue 483); `stock_short`
 * is only a yes or no; `package` keeps a builder package's id, name and installation, not the
 * builder's state, the part's role or the locks asked for.
 */
const PUBLIC_METADATA: Record<string, (v: unknown) => unknown> = {
  courier: (v) => v,
  // On an order line (issue 840): the unit it was sold in. The same facts the shop shows.
  sale_unit: (v) => v,
  // On the online-payment fee line (issue 494): which method and percent, shown as "Payment fee".
  payment_fee: (v) =>
    v && typeof v === "object"
      ? {
          code: String((v as { code?: unknown }).code ?? ""),
          percent: Number((v as { percent?: unknown }).percent ?? 0),
        }
      : null,
  // On a line of a builder package (issue 2106).
  package: (v) => {
    const p = packageOf({ metadata: { package: v } });
    if (!p) return null;
    const [told] = orderInstallations([{ metadata: { package: p } }]);
    return {
      id: p.id,
      ...(told && { label: told.label, install: p.install, install_amount: told.amount }),
    };
  },
  pickup_ready: (v) =>
    v && typeof v === "object" && "at" in v ? { at: (v as { at: unknown }).at } : null,
  // Missing when the paid order was placed (issue 1820): only that, not what or how many. An
  // answer passes through here more than once, so a yes stays a yes.
  stock_short: (v) => v === true || (Array.isArray(v) && v.length > 0),
  // Delivery milestones (issue 789): the time and the ETA only, never who set them (`*_by`).
  tracking: (v) => {
    if (!v || typeof v !== "object" || Array.isArray(v)) return null;
    const t = v as Record<string, unknown>;
    return { packed_at: t.packed_at ?? null, eta: t.eta ?? null };
  },
};

/** Medusa's own "who did it" fields on fulfillments, captures, refunds and returns: staff ids. */
const STAFF_ID_FIELDS = new Set([
  "created_by",
  "marked_shipped_by",
  "requested_by",
  "confirmed_by",
  "declined_by",
  "canceled_by",
]);

/**
 * Medusa's own stock fields and relations. A public answer carries only the stock state (#182),
 * added by `addStoreStock` and our routes. The unit test checks this against Medusa's own names.
 */
const STOCK_FIELD =
  /^(raw_)?(inventory|reservation|location_level|(stocked|reserved|incoming|available)_quantity$)/i;
const namesStock = (path: string) => path.split(/[^a-z_]+/i).some((k) => STOCK_FIELD.test(k));

/** Whether a filter in the query, at any depth, is on a stock field. */
const filtersByStock = (query: unknown): boolean =>
  !!query &&
  typeof query === "object" &&
  Object.entries(query).some(([k, v]) => namesStock(k) || filtersByStock(v));

/** Every `metadata` object, at any depth, reduced to the public keys; staff ids left out. */
export function publicOrderMetadata(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(publicOrderMetadata);
  const sent = asSent(value);
  if (sent !== value) return publicOrderMetadata(sent);
  if (!value || typeof value !== "object" || value instanceof Date) return value;
  return Object.fromEntries(
    Object.entries(value).flatMap(([k, v]) => {
      if (STAFF_ID_FIELDS.has(k)) return [];
      if (k !== "metadata" || !v || typeof v !== "object" || Array.isArray(v)) {
        return [[k, publicOrderMetadata(v)]];
      }
      const kept = Object.entries(v)
        .filter(([mk]) => Object.hasOwn(PUBLIC_METADATA, mk)) // not `in`: no prototype keys
        .map(([mk, mv]) => [mk, PUBLIC_METADATA[mk]!(mv)]);
      // Solved (issue 2169): the customer no longer reads that something is checked.
      if (Object.hasOwn(v, STOCK_SHORT_SOLVED)) kept.push([STOCK_SHORT, false]);
      return [[k, Object.fromEntries(kept)]];
    }),
  );
}

/** Store middleware on order routes: filters the JSON response through publicOrderMetadata. */
export function stripPrivateOrderMetadata(
  _req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
) {
  const json = res.json.bind(res);
  res.json = (body: unknown) => json(publicOrderMetadata(body));
  next();
}

/**
 * Payment sessions and payments as a shopper needs them: `context` is for the provider only, and
 * of the provider's `data` only what publicSessionData allows (a payment has no public data).
 */
const publicPayment = (given: unknown, session: boolean): unknown => {
  const v = asSent(given);
  if (Array.isArray(v)) return v.map((one) => publicPayment(one, session));
  if (!v || typeof v !== "object") return v;
  const kept: Record<string, unknown> = { ...v };
  delete kept.context;
  if ("data" in kept) kept.data = session ? publicSessionData(kept) : {};
  return kept;
};

/**
 * Any store answer: whatever sits under `order` or `orders`, at any depth, is reduced like an
 * order answer; Medusa's staff-id fields, its stock fields and a payment provider's own data are
 * left out, and an order without a number yet has `display_id: null`. All other `metadata` (the customer's, the cart's, a product's) stays, less the few keys
 * that `publicProductMetadata` names.
 * An object is copied only when something in it changes: long product lists pass through as is.
 */
export function customerFacing(given: unknown): unknown {
  const value = asSent(given);
  if (!value || typeof value !== "object") return value;
  const from = value as Record<string, unknown>;
  let out = from;
  for (const k of Object.keys(from)) {
    const drop = STAFF_ID_FIELDS.has(k) || STOCK_FIELD.test(k);
    const kept = drop ? undefined : answerField(k, from[k]);
    if (!drop && kept === from[k]) continue;
    if (out === from) out = (Array.isArray(from) ? [...from] : { ...from }) as typeof out;
    if (drop) delete out[k];
    else out[k] = kept;
  }
  return out;
}

function answerField(key: string, v: unknown): unknown {
  if (key === "metadata") return publicProductMetadata(asSent(v));
  // Below 0 = no order number yet (issue 2271).
  if (key === "display_id" && typeof v === "number") return realOrderNumber(v);
  if (key === "credit_lines") return customerFacing(publicCreditLines(v));
  if (key === "order" || key === "orders") return customerFacing(publicOrderMetadata(v));
  if (key === "payment_session" || key === "payment_sessions") {
    return customerFacing(publicPayment(v, true));
  }
  if (key === "payment" || key === "payments") return customerFacing(publicPayment(v, false));
  return customerFacing(v);
}

const STAFF_CREDIT_FIELDS = new Set(["reference", "reference_id", "metadata"]);

/** Credit lines with their amount; the reference and `metadata` are for staff. */
function publicCreditLines(given: unknown): unknown {
  const v = asSent(given);
  if (Array.isArray(v)) return v.map(publicCreditLines);
  if (!v || typeof v !== "object") return v;
  return Object.fromEntries(Object.entries(v).filter(([k]) => !STAFF_CREDIT_FIELDS.has(k)));
}

/** On every /store route: the last filter before an answer is sent; no sorting or filtering by stock. */
export function customerFacingAnswers(
  req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
) {
  const order: unknown = req.query?.order ?? "";
  if (typeof order !== "string" || namesStock(order) || filtersByStock(req.query)) {
    res.status(400).json({ type: "invalid_data", message: "This order or filter is not valid." });
    return;
  }
  const json = res.json.bind(res);
  res.json = (body: unknown) => json(customerFacing(body));
  next();
}
