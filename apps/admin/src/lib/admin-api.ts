import type { FetchLike } from "./medusa-auth.ts";

/**
 * The server-side pass-through to the shop's Admin API (issue 2310). The browser cannot call
 * `/admin/*` itself: the staff token lives in an httpOnly cookie on this app's host. This adds the
 * token and nothing else. It decides no right: the API's RBAC answers for the token's own role.
 *
 * Only the paths R1 screens use are forwarded. A screen that needs one more adds it here, in one
 * place to review. A `:name` segment is one id of that kind (ID below); every other segment must
 * match exactly, case included. So `/admin/products/export` is not `/admin/products/:product`.
 */
type Method = "GET" | "POST" | "DELETE";

/** Medusa's ids: a prefix and a ULID (generateEntityId). Nothing else stands in for an id. */
const ULID = "[0-9A-HJKMNP-TV-Z]{26}";
const ID: Record<string, RegExp> = {
  product: new RegExp(`^prod_${ULID}$`),
  variant: new RegExp(`^variant_${ULID}$`),
  item: new RegExp(`^iitem_${ULID}$`),
  location: new RegExp(`^sloc_${ULID}$`),
  order: new RegExp(`^order_${ULID}$`),
  customer: new RegExp(`^cus_${ULID}$`),
  price_list: new RegExp(`^plist_${ULID}$`),
  promotion: new RegExp(`^promo_${ULID}$`),
  campaign: new RegExp(`^procamp_${ULID}$`),
  brand: new RegExp(`^brand_${ULID}$`),
  return: new RegExp(`^return_${ULID}$`),
  user: new RegExp(`^user_${ULID}$`),
  invite: new RegExp(`^invite_${ULID}$`),
};

/** Whether `value` is a product id, the same check the pass-through makes (a screen's address). */
export const isProductId = (value: string): boolean => ID.product!.test(value);
/** Whether `value` is an order id (the order drawer's address). */
export const isOrderId = (value: string): boolean => ID.order!.test(value);
/** Whether `value` is a brand id (the brand screen's address). */
export const isBrandId = (value: string): boolean => ID.brand!.test(value);
/** Whether `value` is a customer id (the customer screen's address). */
export const isCustomerId = (value: string): boolean => ID.customer!.test(value);
export const isPriceListId = (value: string): boolean => ID.price_list!.test(value);
export const isPromotionId = (value: string): boolean => ID.promotion!.test(value);
/** Whether `value` is a return id (the returns board's drawer address). */
export const isReturnId = (value: string): boolean => ID.return!.test(value);

type Route = {
  methods: Method[];
  path: string;
  multipart?: true;
  /** The API answers a file of this type, passed on as it came (forwardFile), not JSON. */
  file?: "application/pdf";
  /** A JSON body this route may send; anything else is refused before the API is asked. */
  body?: (json: unknown) => boolean;
};

/** The bulk bar's body: `{ update: [{ id, status }] }` with nothing else (no create, no delete). */
export function isStatusBatch(json: unknown): boolean {
  if (!isPlain(json) || Object.keys(json).join() !== "update") return false;
  const update = json.update;
  return (
    Array.isArray(update) &&
    update.length > 0 &&
    update.length <= 100 &&
    update.every(
      (item) =>
        isPlain(item) &&
        Object.keys(item).sort().join() === "id,status" &&
        typeof item.id === "string" &&
        isProductId(item.id) &&
        (item.status === "published" || item.status === "draft"),
    )
  );
}

const isPlain = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** Cancelling a return (issue 440): Medusa's own route, sent with nothing in it. */
export const isEmptyBody = (json: unknown): boolean =>
  isPlain(json) && Object.keys(json).length === 0;

/** The old product of a replacement will not come back (lib/replacement-return.ts). */
const NOT_COMING = ["customer_keeps", "lost", "unreachable", "other"];
const NOT_CHARGED = ["faulty", "lost", "agreed", "other"];
const keysOf = (json: Record<string, unknown>) => Object.keys(json).sort().join();
/** Whole taka, as the server's figures are (lib/replacement-return.ts rounds them). */
const isTaka = (v: unknown, min: number) =>
  typeof v === "number" && Number.isInteger(v) && v >= min && v <= 100_000_000;

/**
 * What the returns board writes about a return (issues 440, 437): `{ message }` after declining
 * or cancelling it (at most 500 characters, or null to take it back), `{ finished }`, or, for a
 * replacement of which only part came back, `{ finished: true, reason }` with a not-coming reason.
 * Never a message with a flag.
 */
export function isReturnNoticeBody(json: unknown): boolean {
  if (!isPlain(json)) return false;
  const keys = keysOf(json);
  if (keys === "finished") return typeof json.finished === "boolean";
  if (keys === "finished,reason") {
    return json.finished === true && NOT_COMING.includes(json.reason as string);
  }
  if (keys !== "message") return false;
  const m = json.message;
  return m === null || (typeof m === "string" && [...m].length <= 500);
}

/** An order line: Medusa's `ordli_` id. */
const ORDER_LINE = new RegExp(`^ordli_${ULID}$`);

/** Receiving (issue 437): `{ items: [{ id, quantity }] }`, order lines and whole pieces only. */
export function isReturnItemsBody(json: unknown): boolean {
  if (!isPlain(json) || keysOf(json) !== "items" || !Array.isArray(json.items)) return false;
  const items = json.items as unknown[];
  const ids = new Set<unknown>();
  return (
    items.length > 0 &&
    items.length <= 50 &&
    items.every(
      (item) =>
        isPlain(item) &&
        keysOf(item) === "id,quantity" &&
        typeof item.id === "string" &&
        ORDER_LINE.test(item.id) &&
        !ids.has(item.id) &&
        ids.add(item.id) !== undefined &&
        isTaka(item.quantity, 1) &&
        (item.quantity as number) <= 999,
    )
  );
}

/**
 * A replacement's old product will not come back (issue 437): `{ reason, owed, note? }`. `owed`
 * is the server's own figure sent back; the server refuses any other one.
 */
export function isNotComingBody(json: unknown): boolean {
  if (!isPlain(json)) return false;
  const keys = keysOf(json);
  if (keys !== "owed,reason" && keys !== "note,owed,reason") return false;
  if (!NOT_COMING.includes(json.reason as string) || !isTaka(json.owed, 0)) return false;
  const note = json.note;
  return (
    note === undefined ||
    (typeof note === "string" && note.trim() !== "" && [...note].length <= 1000)
  );
}

/** The customer does not pay for it (issue 437): `{ reason, amount }`, the server's own figure. */
export function isNotChargedBody(json: unknown): boolean {
  return (
    isPlain(json) &&
    keysOf(json) === "amount,reason" &&
    NOT_CHARGED.includes(json.reason as string) &&
    isTaka(json.amount, 1)
  );
}

export const ALLOWED: readonly Route[] = [
  { methods: ["GET"], path: "/admin/me/permissions" },
  // The activity card (#2364), and the history of an order and a customer: `audit.view`, filtered by the query.
  { methods: ["GET"], path: "/admin/audit" },
  // Products list and its filters (R1-6, R1-7).
  { methods: ["GET"], path: "/admin/products-overview" },
  // POST: a brand or category added from a New product picker (issue 2360): `catalogue.edit`.
  { methods: ["GET", "POST"], path: "/admin/brands" },
  // One brand: its name for a list's filter (issue 2339, `catalogue.view`), and the Brands screen
  // (issue 394): change it, and delete it while no product has it (`catalogue.edit`).
  { methods: ["GET", "POST", "DELETE"], path: "/admin/brands/:brand" },
  // The brand page's own texts: `catalogue.edit`, or `catalogue.edit_content` + `content.publish`.
  { methods: ["POST"], path: "/admin/brands/:brand/content" },
  { methods: ["GET", "POST"], path: "/admin/product-categories" },
  // The list's bulk bar (issue 2360): publish or make draft. The route table checks each product
  // with productBatch, so prices and stock settings in the body still need their own rights.
  { methods: ["POST"], path: "/admin/products/batch", body: isStatusBatch },
  // A new product (R1-14): the sales channel the shop sells through.
  { methods: ["GET"], path: "/admin/shop-channel" },
  // Product screen: basics, a new product, specifications (R1-8, R1-11).
  { methods: ["POST"], path: "/admin/products" },
  { methods: ["GET", "POST"], path: "/admin/products/:product" },
  { methods: ["POST"], path: "/admin/products/:product/details" },
  { methods: ["GET", "POST"], path: "/admin/products/:product/attributes" },
  // The Bangla version card (#2371): the route's other content keys are not sent.
  { methods: ["POST"], path: "/admin/products/:product/content" },
  // Search appearance (issue 2362).
  { methods: ["POST"], path: "/admin/products/:product/seo" },
  // The data check banner (#2365): staff-only checks and possible duplicates.
  { methods: ["GET"], path: "/admin/product-checks" },
  { methods: ["POST"], path: "/admin/products/:product/check" },
  { methods: ["POST"], path: "/admin/products/:product/check/resolve" },
  // Advanced SEO (issue 2363): does the canonical page work as one?
  { methods: ["GET"], path: "/admin/seo/canonical-check" },
  { methods: ["POST"], path: "/admin/products/:product/variants/:variant" },
  // Prices (R1-5, R1-9).
  { methods: ["GET", "POST"], path: "/admin/variants/:variant/pricing" },
  { methods: ["POST"], path: "/admin/variants/:variant/shop-price" },
  { methods: ["POST"], path: "/admin/variants/:variant/cost" },
  // Quantity prices on the product screen (#2366).
  { methods: ["GET", "POST"], path: "/admin/variants/:variant/quantity-prices" },
  // Put on sale (issue 2390): DELETE ends the open sale and takes no body.
  { methods: ["GET", "POST", "DELETE"], path: "/admin/variants/:variant/sale" },
  // Photos (R1-10). Only the upload takes a file.
  { methods: ["POST"], path: "/admin/uploads", multipart: true },
  { methods: ["GET"], path: "/admin/media" },
  { methods: ["POST"], path: "/admin/media/attach" },
  // Stock counts (R1-12).
  { methods: ["GET"], path: "/admin/stock-by-location" },
  { methods: ["POST"], path: "/admin/inventory-items/:item/location-levels" },
  { methods: ["POST"], path: "/admin/inventory-items/:item/location-levels/:location" },
  // Orders (issue 2360, B05): the queue, Medusa's search, one order and its history. Read only.
  { methods: ["GET"], path: "/admin/order-queue" },
  { methods: ["GET"], path: "/admin/orders" },
  { methods: ["GET"], path: "/admin/orders/:order" },
  // The drawer's only writes (issue 2405): a COD call result and a staff note, both appended by
  // the API with the staff member and time, `orders.edit`, audited (order.cod_call, order.note).
  { methods: ["POST"], path: "/admin/orders/:order/cod-call" },
  { methods: ["POST"], path: "/admin/orders/:order/notes" },
  // The order's invoice (issue 2406): a PDF, `orders.view`. The only path with a dot.
  { methods: ["GET"], path: "/admin/orders/:order/invoice.pdf", file: "application/pdf" },
  // Returns board (issues 437, 440): the open returns, how each stands (the server works it out)
  // and the writes the old admin's return card makes. Reading: `orders.view`; writing:
  // `refunds.create`, audited on the server (order.return_notice; Medusa's own for the others).
  { methods: ["GET"], path: "/admin/returns" },
  { methods: ["GET"], path: "/admin/orders/:order/return-notices" },
  // DELETE declines a customer's request (Medusa deletes it), POST accepts it (Medusa's confirm,
  // issue 437). A DELETE carries no body; the rule is for the POST.
  { methods: ["POST", "DELETE"], path: "/admin/returns/:return/request", body: isEmptyBody },
  { methods: ["POST"], path: "/admin/returns/:return/cancel", body: isEmptyBody },
  { methods: ["POST"], path: "/admin/returns/:return/notice", body: isReturnNoticeBody },
  // The rest of the flow (issue 437), as the old admin sends it: accept a request (Medusa's
  // confirm); receive, begun, counted as good (back to stock) or damaged (not), then confirmed,
  // each allowed only at the staff member's own stock locations (route table: stockAt); drop a
  // receive that was begun; a replacement's steps. All `refunds.create`. Refunds are not here.
  // POST begins a receive, DELETE drops one begun and not confirmed (no body).
  { methods: ["POST", "DELETE"], path: "/admin/returns/:return/receive", body: isEmptyBody },
  { methods: ["POST"], path: "/admin/returns/:return/receive-items", body: isReturnItemsBody },
  { methods: ["POST"], path: "/admin/returns/:return/dismiss-items", body: isReturnItemsBody },
  { methods: ["POST"], path: "/admin/returns/:return/receive/confirm", body: isEmptyBody },
  { methods: ["POST"], path: "/admin/returns/:return/not-coming", body: isNotComingBody },
  { methods: ["POST"], path: "/admin/returns/:return/not-charged", body: isNotChargedBody },
  // Customers (issue 422): the list, one customer with its figures, orders, quotations and the
  // audit entries about it. Read only: changes are made in the old admin for now.
  { methods: ["GET"], path: "/admin/customers" },
  { methods: ["GET"], path: "/admin/customers/:customer" },
  { methods: ["GET"], path: "/admin/customers/:customer/summary" },
  // The one change (issue 2000): the Owner sends a link that adds an email to an account without
  // one. Owner only, rate-limited and audited on the server.
  { methods: ["POST"], path: "/admin/customers/:customer/email-recovery" },
  { methods: ["GET"], path: "/admin/quotations" },
  // Insights (issue 452): the sales report, `reports.view` (Owner, Manager and Accounts). Read only.
  { methods: ["GET"], path: "/admin/insights/sales" },
  // Promotions (#2391): sale campaigns and flash deals are price lists (prices.view / .edit) ...
  { methods: ["GET", "POST"], path: "/admin/price-lists" },
  { methods: ["GET", "POST"], path: "/admin/price-lists/:price_list" },
  { methods: ["GET", "POST"], path: "/admin/price-lists/:price_list/flash-deal" },
  { methods: ["POST"], path: "/admin/price-lists/:price_list/campaign" },
  { methods: ["POST"], path: "/admin/price-campaigns/preview" },
  // ... coupons are promotions, Owner only on the API.
  { methods: ["GET", "POST"], path: "/admin/promotions" },
  { methods: ["GET", "POST"], path: "/admin/promotions/:promotion" },
  { methods: ["POST"], path: "/admin/promotions/:promotion/rules/batch" },
  { methods: ["POST"], path: "/admin/promotions/:promotion/activate" },
  { methods: ["POST"], path: "/admin/campaigns" },
  // GET: how many coupons share the dates (only then are they read-only here).
  { methods: ["GET", "POST"], path: "/admin/campaigns/:campaign" },
  // Settings → Staff (issue 286, moved from the old admin). The same routes as its Roles & staff
  // page, each checked and audited on the server: the list and the roles (`staff.manage` or
  // `staff.invite_limited`), the locations a showroom or warehouse role needs (`stock.view`).
  { methods: ["GET"], path: "/admin/staff" },
  { methods: ["GET"], path: "/admin/roles" },
  { methods: ["GET"], path: "/admin/stock-locations" },
  // Invites: POST checks which role this person may give and where (invite limits, location
  // scope). The waiting ones are Medusa's (token hidden by hideInviteToken); their link is asked
  // for one invite at a time, under the same rule, and logged as staff.invite_link.
  { methods: ["GET", "POST"], path: "/admin/staff/invites" },
  { methods: ["POST"], path: "/admin/staff/invites/:invite/link" },
  { methods: ["GET"], path: "/admin/invites" },
  { methods: ["POST"], path: "/admin/invites/:invite/resend" },
  { methods: ["DELETE"], path: "/admin/invites/:invite" },
  // Role and on/off: the last-Owner lock and the limits are the route's; disable and enable are
  // `staff.manage` only, and the Cloudflare Access staff sync follows them (issue 1416).
  { methods: ["POST"], path: "/admin/users/:user/role" },
  { methods: ["POST"], path: "/admin/users/:user/disable" },
  { methods: ["POST"], path: "/admin/users/:user/enable" },
];

/**
 * Plain segments only: no dots, no percent-encoding, no empty segment, no trailing slash. The
 * one exception is a final `.pdf`, which still has to match a route's literal segment
 * (`invoice.pdf`).
 */
const PLAIN_PATH = /^(?:\/[A-Za-z0-9_-]{1,120}){2,8}(?:\.pdf)?$/;

/** The allowed route for `method path`, or null. `path` is the raw path, as the browser sent it. */
export function allowedRoute(method: string, path: string): Route | null {
  if (!PLAIN_PATH.test(path)) return null;
  const parts = path.split("/");
  return (
    ALLOWED.find((route) => {
      if (!route.methods.includes(method as Method)) return false;
      const want = route.path.split("/");
      return (
        want.length === parts.length &&
        want.every((seg, i) =>
          seg.startsWith(":") ? ID[seg.slice(1)]!.test(parts[i]!) : seg === parts[i],
        )
      );
    }) ?? null
  );
}

export const JSON_LIMIT = 1_000_000;
/** Below the 10 MB Next.js lets a request body through its proxy. */
export const UPLOAD_LIMIT = 9_000_000;
const QUERY_LIMIT = 4_000;

export type PassRequest = {
  method: string;
  /** Raw `/admin/...` path. */
  path: string;
  /** Raw query string with its `?`, or "". */
  search: string;
  /** `Sec-Fetch-Site` as the browser sent it. */
  site: string | null;
  contentType: string | null;
  contentLength: number | null;
};

export type Refusal = { status: 403 | 413 | 415; error: string };

/**
 * Whether the request may be forwarded at all. Every check here happens before the API is asked:
 * a refusal sends nothing.
 */
export function refuse(req: PassRequest): Refusal | null {
  // Only this app's own pages. A link or form from another site, even a sub-domain, never passes.
  if (req.site !== "same-origin") return { status: 403, error: "refused" };
  const route = allowedRoute(req.method, req.path);
  if (!route || req.search.length > QUERY_LIMIT) return { status: 403, error: "refused" };
  // No body is forwarded for these (app/api/admin/[...path]/route.ts).
  if (req.method === "GET" || req.method === "DELETE") return null;
  const mime = req.contentType?.split(";")[0]?.trim().toLowerCase() ?? "";
  const multipart = mime === "multipart/form-data";
  if (!(mime === "application/json" || (multipart && route.multipart))) {
    return { status: 415, error: "type" };
  }
  const limit = multipart ? UPLOAD_LIMIT : JSON_LIMIT;
  if (req.contentLength === null || req.contentLength > limit) {
    return { status: 413, error: "size" };
  }
  return null;
}

export type Checked = { body: ArrayBuffer; contentType: string | null };

/**
 * A route with a `body` rule: the JSON body is checked against it (413/415 came before), and
 * what is forwarded is the checked value written out again as JSON, never the bytes as sent.
 * Other routes forward the body as it came.
 */
export function checkBody(req: PassRequest, body: ArrayBuffer): Checked | Refusal {
  const check = allowedRoute(req.method, req.path)?.body;
  if (!check) return { body, contentType: req.contentType };
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder().decode(body));
  } catch {
    return { status: 403, error: "refused" };
  }
  if (!check(parsed)) return { status: 403, error: "refused" };
  const out = new TextEncoder().encode(JSON.stringify(parsed));
  return {
    body: out.buffer.slice(out.byteOffset, out.byteOffset + out.byteLength) as ArrayBuffer,
    contentType: "application/json",
  };
}

export type Forwarded = { status: number; body: unknown };

const UNAVAILABLE: Forwarded = { status: 503, body: { error: "unavailable" } };

/**
 * Asks the API with the staff token and returns its status and JSON. Nothing of the browser's
 * request is copied but the method, path, query, body and its type: no cookie, no origin, no other
 * header. No answer, or one that is not JSON from a broken upstream, is 503.
 */
export async function forward(
  fetchImpl: FetchLike,
  origin: string,
  token: string,
  req: Pick<PassRequest, "method" | "path" | "search" | "contentType">,
  body: ArrayBuffer | null,
  ip: string | undefined,
): Promise<Forwarded> {
  const headers = apiHeaders(token, ip, "application/json");
  if (body && req.contentType) headers.set("content-type", req.contentType);
  let res: Response;
  try {
    res = await fetchImpl(`${origin}${req.path}${req.search}`, {
      method: req.method,
      headers,
      body: body ?? undefined,
      redirect: "manual",
      signal: AbortSignal.timeout(body && body.byteLength > JSON_LIMIT ? 60_000 : 20_000),
    });
  } catch {
    return UNAVAILABLE;
  }
  return readJson(res);
}

function apiHeaders(token: string, ip: string | undefined, accept: string): Headers {
  const headers = new Headers({
    accept,
    authorization: `Bearer ${token}`,
    // As for sign-in: the API is asked over http inside the installation (medusa-auth.ts).
    "x-forwarded-proto": "https",
  });
  if (ip) headers.set("x-forwarded-for", ip);
  return headers;
}

async function readJson(res: Response): Promise<Forwarded> {
  const text = await res.text().catch(() => null);
  // The API never redirects; a redirect or a body that breaks off is not an answer.
  if (text === null || (res.status >= 300 && res.status < 400)) return UNAVAILABLE;
  if (!text) return { status: res.status, body: null };
  try {
    return { status: res.status, body: JSON.parse(text) as unknown };
  } catch {
    // An HTML page from a proxy in between (502, 504) is not the API's answer either.
    return res.status >= 400 && res.status < 500 ? { status: res.status, body: null } : UNAVAILABLE;
  }
}

/** Far above an invoice of many pages; a bigger answer is not passed on. */
export const FILE_LIMIT = 10_000_000;

export type ForwardedFile = { status: 200; bytes: ArrayBuffer; type: string; name: string };

/**
 * A file route (issue 2406): a GET asked as forward() asks, with the file's type in Accept. A 200
 * of that type within FILE_LIMIT comes back as its bytes and a safe file name; any other answer is
 * read as forward() reads it (a status and its JSON, or 503).
 */
export async function forwardFile(
  fetchImpl: FetchLike,
  origin: string,
  token: string,
  req: Pick<PassRequest, "path" | "search">,
  type: string,
  ip: string | undefined,
): Promise<ForwardedFile | Forwarded> {
  let res: Response;
  try {
    res = await fetchImpl(`${origin}${req.path}${req.search}`, {
      method: "GET",
      headers: apiHeaders(token, ip, type),
      redirect: "manual",
      signal: AbortSignal.timeout(30_000),
    });
  } catch {
    return UNAVAILABLE;
  }
  const got = res.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase();
  if (res.status !== 200) return readJson(res);
  if (got !== type || Number(res.headers.get("content-length") ?? 0) > FILE_LIMIT) {
    return UNAVAILABLE;
  }
  const bytes = await res.arrayBuffer().catch(() => null);
  if (!bytes || bytes.byteLength > FILE_LIMIT) return UNAVAILABLE;
  return { status: 200, bytes, type, name: fileName(res.headers.get("content-disposition")) };
}

/** `invoice-1042.pdf` from the API's Content-Disposition, or `file.pdf`. */
export function fileName(disposition: string | null): string {
  return /filename="([A-Za-z0-9_-]{1,80}\.pdf)"/.exec(disposition ?? "")?.[1] ?? "file.pdf";
}
