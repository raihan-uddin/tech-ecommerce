import type { FetchLike } from "./medusa-auth.ts";

/**
 * The server-side pass-through to the shop's Admin API (issue 2310). The browser cannot call
 * `/admin/*` itself: the staff token lives in an httpOnly cookie on this app's host. This adds the
 * token and nothing else. It decides no right: the API's RBAC answers for the token's own role.
 *
 * Only the paths R1 screens use are forwarded. A screen that needs one more adds it here, in one
 * place to review. A `:name` segment is one id of that kind (ID below); every other segment must
 * match exactly, case included. So `/admin/products/batch` is not `/admin/products/:product`.
 */
type Method = "GET" | "POST";

/** Medusa's ids: a prefix and a ULID (generateEntityId). Nothing else stands in for an id. */
const ULID = "[0-9A-HJKMNP-TV-Z]{26}";
const ID: Record<string, RegExp> = {
  product: new RegExp(`^prod_${ULID}$`),
  variant: new RegExp(`^variant_${ULID}$`),
  item: new RegExp(`^iitem_${ULID}$`),
  location: new RegExp(`^sloc_${ULID}$`),
  price_list: new RegExp(`^plist_${ULID}$`),
  promotion: new RegExp(`^promo_${ULID}$`),
  campaign: new RegExp(`^procamp_${ULID}$`),
};

/** Whether `value` is a product id, the same check the pass-through makes (a screen's address). */
export const isProductId = (value: string): boolean => ID.product!.test(value);
export const isPriceListId = (value: string): boolean => ID.price_list!.test(value);
export const isPromotionId = (value: string): boolean => ID.promotion!.test(value);

type Route = { methods: Method[]; path: string; multipart?: true };

export const ALLOWED: readonly Route[] = [
  { methods: ["GET"], path: "/admin/me/permissions" },
  // The product screen's activity card (#2364): `audit.view`, filtered by the query.
  { methods: ["GET"], path: "/admin/audit" },
  // Products list and its filters (R1-6, R1-7).
  { methods: ["GET"], path: "/admin/products-overview" },
  { methods: ["GET"], path: "/admin/brands" },
  { methods: ["GET"], path: "/admin/product-categories" },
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
  // Photos (R1-10). Only the upload takes a file.
  { methods: ["POST"], path: "/admin/uploads", multipart: true },
  { methods: ["GET"], path: "/admin/media" },
  { methods: ["POST"], path: "/admin/media/attach" },
  // Stock counts (R1-12).
  { methods: ["GET"], path: "/admin/stock-by-location" },
  { methods: ["POST"], path: "/admin/inventory-items/:item/location-levels" },
  { methods: ["POST"], path: "/admin/inventory-items/:item/location-levels/:location" },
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
];

/** Plain segments only: no dots, no percent-encoding, no empty segment, no trailing slash. */
const PLAIN_PATH = /^(?:\/[A-Za-z0-9_-]{1,120}){2,8}$/;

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
  if (req.method === "GET") return null;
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
  const headers = new Headers({
    accept: "application/json",
    authorization: `Bearer ${token}`,
    // As for sign-in: the API is asked over http inside the installation (medusa-auth.ts).
    "x-forwarded-proto": "https",
  });
  if (ip) headers.set("x-forwarded-for", ip);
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
