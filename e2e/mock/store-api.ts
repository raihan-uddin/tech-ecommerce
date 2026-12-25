// Minimal Medusa Store API stand-in for local review and Playwright smoke tests of the storefront
// without a backend: regions, product categories, products, business settings (issue 367 shape), carts and checkout (carts.ts).
// Run: node e2e/mock/store-api.ts [port=9100]; then start the storefront with
// MEDUSA_BACKEND_URL=http://localhost:9100 MEDUSA_PUBLISHABLE_KEY=pk_mock.
// Fixture values are sample data (not a client's real details).
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { handleAuth } from "./auth.ts";
import { handleBuilder, packageForCart } from "./builder.ts";
import { handleBuilderAccount } from "./builder-account.ts";
import { handleCarts } from "./carts.ts";
import { handleOwnDemand, recordDemand } from "./demand.ts";
import { handleWishlist } from "./wishlist.ts";
import { handleEmailOptOut } from "./email-opt-out.ts";
import { handleReviews } from "./reviews.ts";
import {
  brandBestSellers,
  brandContent,
  categories,
  comparisons,
  filterPages,
  GATEWAYS_ON,
  paymentMarks,
  products,
  region,
  settings,
  storefront,
  type GatewaySwitches,
} from "./fixtures.ts";
import { categoryFacets, search, type SearchBody } from "./meili.ts";

const port = Number(process.argv[2] ?? 9100);
/**
 * E2E_SLOW_WALK_MS: the catalogue walk (the storefront's whole-catalogue list, fields
 * `handle,updated_at,…`) answers this late, as a cold backend right after a deploy does
 * (cold-start.spec.ts, issue 1482). Everything else answers at once.
 */
const slowWalkMs = Number(process.env.E2E_SLOW_WALK_MS ?? 0);

/**
 * Test hook (cart.spec.ts): a product's stock as the cart page's check (`id` query) sees it, after
 * it changed while the product was in a cart. The product page (`handle` query) sees it too, once
 * its cached copy is revalidated (catalogue-cache.spec.ts); listings keep the fixture state.
 * POST /__mock/stock?product=<id>&state=out|low[&left=n]; without `state` the override is removed.
 */
const stockNow = new Map<string, { stock_state: string; low_stock_qty?: number }>();

/** Test hook (shop-status.spec.ts): POST /__mock/ready?state=down|up, what `/ready` answers. */
let readyNow = true;

/**
 * Test hook (backend-away.spec.ts, issue 1940): POST /__mock/away?state=on|hang|index|off. While on, every
 * other path closes the connection without an answer, as a stopped backend does. `hang`: the
 * connection stays open and never gets one (issue 1996). `index`: only the search index is away.
 */
let awayNow = "off";

/**
 * Test hook (theme.spec.ts): Theme & Layout as the shop published it in admin (issue 353).
 * POST /__mock/theme with the theme as JSON; an empty body goes back to "nothing published".
 * The storefront shows it after its `settings` tag is revalidated.
 */
let themeNow: unknown = null;
/** The saved theme draft the admin-only preview shows (issue 358). */
let themeDraftNow: unknown = null;
/** The one start-link token this mock exchanges, and the session token it gives for it. */
const MOCK_LINK_TOKEN = `e2e-link.${"L".repeat(43)}`;
const MOCK_PREVIEW_TOKEN = `e2e-preview.${"A".repeat(43)}`;

/**
 * Test hook (free-delivery-off.spec.ts, banner-fees.spec.ts): override `delivery` in storefront
 * settings (issues 1028, 1544). POST /__mock/delivery with `{ free_over?: number | null,
 * inside_dhaka?: number | null, outside_dhaka?: number | null }` (null = the fee is not read); an
 * empty body goes back to the fixture default. The storefront shows it after its `settings` tag is
 * revalidated.
 */
let freeOverNow: number | null | undefined = undefined;
let feesNow: { inside_dhaka?: number | null; outside_dhaka?: number | null } = {};

/**
 * Test hook (banner-fees.spec.ts): the banners saved in admin → Home banners (issue 1081), as
 * `home_banners` in storefront settings. POST /__mock/home-banners with the setting's value; an
 * empty body goes back to none saved (client.json banners).
 */
let homeBannersNow: unknown = undefined;

/**
 * Test hook (meta-pixel.spec.ts, issue 558): the Meta pixel id and whether a Conversions API
 * token is saved, as `analytics` of the storefront settings. POST /__mock/analytics with
 * `{ meta_pixel_id?, meta_server_events? }`; an empty body goes back to GA4 only (and forgets the
 * relayed events). The storefront shows it after its `settings` tag is revalidated.
 * `metaEvents`: what the storefront's relay sent to POST /store/meta/events, read back with
 * GET /__mock/meta-events.
 */
let analyticsNow: Record<string, unknown> = storefront.analytics;
let metaEvents: unknown[] = [];

/**
 * Test hook (feature-switches.spec.ts): the shop's demand switches (Business & legal → Stock,
 * #323, #1430). POST /__mock/demand with `{ notify_me?, product_requests? }`; an empty body goes
 * back to both on. The storefront shows it after its `settings` tag is revalidated.
 */
let demandNow = storefront.demand;

/**
 * Test hook (out-of-stock-settings.spec.ts, issue 817): where listings put sold-out products,
 * `last` | `natural` | `hide`. POST /__mock/listing with `{ out_of_stock }`; an empty body goes
 * back to `last`. The storefront follows after its `settings` tag is revalidated.
 */
let listingNow: { out_of_stock: string } = { out_of_stock: "last" };

/**
 * Test hook (out-of-stock-settings.spec.ts, issue 817): the public waiting count a product page
 * shows, as `GET /store/demand/waiting/:product_id` answers it (null = not shown). POST
 * /__mock/waiting with `{ product, count }`; an empty body clears every count. The page follows
 * after its `product:<handle>` tag is revalidated.
 */
const waitingNow = new Map<string, number | null>();

/**
 * Test hook (footer-settings.spec.ts): the gateways' "Show at checkout" switches as the shop set
 * them in admin (issue 945). POST /__mock/gateways with `{ sslcommerz?: boolean, bkash?: boolean }`;
 * an empty body goes back to the fixture default (both on). Only `payment_marks` and
 * `payment_gateway` follow it; the payment step's gateway stays a per-cart hook (carts.ts). The
 * storefront shows it after its `settings` tag is revalidated.
 */
let gatewaysNow: GatewaySwitches = GATEWAYS_ON;

/**
 * Test hook (flash-deals.spec.ts): the flash deal that is live in the mock shop (issue 1073).
 * POST /__mock/flash-deal with `{ ends_in: seconds, products: [{ id, quantity?, claimed?,
 * sold_out? }] }` (a sold-out product keeps its normal price);
 * an empty body goes back to "no deal" (the default, so no other journey sees the section).
 * While it is live, `GET /store/flash-deals` returns it and the deal's products are priced from
 * its price list (20 % under the list price), as Medusa's calculated price would be. The
 * storefront shows it after its `listing` tag is revalidated.
 */
const FLASH_LIST = "plist_mock_flash";
type FlashRow = {
  id: string;
  quantity?: number | null;
  claimed?: number | null;
  /** Its quantity is used up: the backend took its deal price away. */
  sold_out?: boolean;
};
let flashNow: {
  starts_at: string;
  ends_at: string;
  fixed: boolean;
  products: FlashRow[];
} | null = null;
// A deal with a fixed end (`ends_at` in the hook) stays live until reset: a test that fixes the
// browser's clock picks the end for it, so the server's real clock must not expire it.
const flashLive = () =>
  flashNow && (flashNow.fixed || new Date(flashNow.ends_at) > new Date()) ? flashNow : null;

/** The product as the Store API prices it while it is in the live flash deal. */
function withFlashPrice<P extends (typeof products)[number]>(p: P): P {
  if (!flashLive()?.products.some((row) => row.id === p.id && !row.sold_out)) return p;
  return {
    ...p,
    variants: p.variants.map((v) => ({
      ...v,
      calculated_price: {
        calculated_amount: Math.round(v.calculated_price.calculated_amount * 0.8),
        original_amount: v.calculated_price.calculated_amount,
        calculated_price: { price_list_id: FLASH_LIST },
      },
    })),
  };
}

/**
 * Test hook (campaigns.spec.ts): the campaign pages staff published in admin (issues 243, 244).
 * POST /__mock/campaigns with `{ campaigns: [{ slug, title, starts_in, ends_in, …rest }] }`,
 * `starts_in` / `ends_in` in seconds from now (negative = in the past); an empty body goes back
 * to none (the default). Served as `campaign_pages` of the storefront settings; the storefront
 * shows it after its `settings` tag is revalidated.
 */
let campaignsNow: unknown[] = [];

/**
 * Test hook (campaigns.spec.ts): the public coupon codes (GET /store/offers/coupons, issue 243),
 * as the backend lists them. POST /__mock/coupons with `{ coupons: [...] }`; an empty body goes
 * back to none (the default).
 */
let couponsNow: unknown[] = [];

const notFoundReports: unknown[] = [];

function json(res: import("node:http").ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}

createServer((req, res) => {
  const url = new URL(req.url ?? "/", `http://localhost:${port}`);
  if (
    slowWalkMs &&
    url.pathname === "/store/products" &&
    url.searchParams.get("fields")?.startsWith("handle,updated_at")
  ) {
    setTimeout(() => handle(req, res), slowWalkMs);
    return;
  }
  handle(req, res);
}).listen(port, () => console.log(`mock store api on http://localhost:${port}`));

function handle(req: IncomingMessage, res: ServerResponse) {
  const url = new URL(req.url ?? "/", `http://localhost:${port}`);
  const q = url.searchParams;
  const limit = Number(q.get("limit") ?? 50);
  const offset = Number(q.get("offset") ?? 0);
  if (!url.pathname.startsWith("/__mock/")) {
    if (awayNow === "on") return void req.socket.destroy();
    if (awayNow === "hang") return;
    if (awayNow === "index" && url.pathname === "/multi-search") return json(res, 503, {});
  }
  switch (url.pathname) {
    case "/store/regions":
      return json(res, 200, { regions: [region], count: 1, limit, offset });
    case "/store/product-categories": {
      const handle = q.get("handle");
      const list = handle ? categories.filter((c) => c.handle === handle) : categories;
      return json(res, 200, { product_categories: list, count: list.length, limit, offset });
    }
    case "/store/products": {
      // `handle`: one (the product page) or several (its "Compare with" links, issue 904).
      const handles = [...q]
        .filter(([k]) => k === "handle" || k.startsWith("handle["))
        .map(([, v]) => v);
      // The JS SDK sends arrays as category_id[0]=…; accept every category_id key form.
      const catIds = [...q].filter(([k]) => k.startsWith("category_id")).map(([, v]) => v);
      let list = products.map(withFlashPrice);
      // The product page reads the stock override too (catalogue-cache.spec.ts, issue 1274).
      if (handles.length) {
        list = list
          .filter((p) => handles.includes(p.handle))
          .map((p) => ({ ...p, ...stockNow.get(p.id) })) as typeof list;
      }
      // `id` (one or several, as the SDK sends them): the cart page's stock check.
      const ids = [...q].filter(([k]) => k === "id" || k.startsWith("id[")).map(([, v]) => v);
      if (ids.length) {
        list = list
          .filter((p) => ids.includes(p.id))
          .map((p) => ({ ...p, ...stockNow.get(p.id) })) as typeof list;
      }
      // `variants[id][0]=…` (Medusa's variant filter): a guest's browser wishlist (issue 1555).
      const variantIds = [...q].filter(([k]) => k.startsWith("variants[id]")).map(([, v]) => v);
      if (variantIds.length) {
        list = list.filter((p) => p.variants.some((v) => variantIds.includes(v.id)));
      }
      // Core `q`: a case-insensitive match on the title (the search page until Meilisearch).
      const text = q.get("q")?.toLowerCase();
      if (text) list = list.filter((p) => p.title.toLowerCase().includes(text));
      if (catIds.length) list = list.filter((p) => p.categories.some((c) => catIds.includes(c.id)));
      if (q.get("order") === "-created_at")
        list = [...list].sort((a, b) => b.created_at.localeCompare(a.created_at));
      // Medusa 2.23.1 returns categories only for `*categories`; `categories.id` and
      // `+categories.id` are dropped silently (#735). Mirror that so a wrong field list fails here.
      const fields = q.get("fields");
      const page = list.slice(offset, offset + limit);
      return json(res, 200, {
        products:
          fields && !fields.split(",").includes("*categories")
            ? page.map((p) => ({ ...p, categories: undefined }))
            : page,
        count: list.length,
        limit,
        offset,
      });
    }
    // The products switched on for the home page's Featured row (issue 1118), newest first.
    case "/store/featured-products": {
      const flagged = products
        .filter((p) => p.metadata.featured === true && p.metadata.seo_noindex !== true)
        .sort((a, b) => b.created_at.localeCompare(a.created_at));
      return json(res, 200, {
        products: flagged.slice(0, limit).map((p) => ({ id: p.id })),
        limit,
      });
    }
    case "/store/flash-deals": {
      const deal = flashLive();
      return json(res, 200, {
        flash_deal: deal && {
          id: FLASH_LIST,
          starts_at: deal.starts_at,
          ends_at: deal.ends_at,
          products: deal.products.map((row) => ({
            id: row.id,
            quantity: row.quantity ?? null,
            claimed: row.quantity ? (row.claimed ?? 0) : null,
            sold_out: row.sold_out === true,
          })),
        },
      });
    }
    case "/__mock/flash-deal": {
      let raw = "";
      req.on("data", (c) => (raw += c));
      req.on("end", () => {
        if (!raw) flashNow = null;
        else {
          const body = JSON.parse(raw) as {
            ends_in?: number;
            ends_at?: string;
            products: FlashRow[];
          };
          const fixed = body.ends_at !== undefined;
          flashNow = {
            starts_at: new Date(Date.now() - 3_600_000).toISOString(),
            ends_at: fixed
              ? new Date(body.ends_at!).toISOString()
              : new Date(Date.now() + (body.ends_in ?? 0) * 1000).toISOString(),
            fixed,
            products: body.products,
          };
        }
        json(res, 200, { ok: true });
      });
      return;
    }
    case "/__mock/stock": {
      const state = q.get("state");
      const id = q.get("product") ?? "";
      if (!state) stockNow.delete(id);
      else {
        stockNow.set(id, {
          stock_state: state,
          ...(q.has("left") ? { low_stock_qty: Number(q.get("left")) } : {}),
        });
      }
      return json(res, 200, { ok: true });
    }
    // The backend's readiness (shop-status.spec.ts, issue 1872).
    case "/ready":
      return json(res, readyNow ? 200 : 503, { status: readyNow ? "ok" : "error" });
    case "/__mock/away":
      awayNow = q.get("state") ?? "off";
      return json(res, 200, { ok: true });
    case "/__mock/ready":
      readyNow = q.get("state") !== "down";
      return json(res, 200, { ok: true });
    case "/store/settings/business":
      return json(res, 200, { business: settings });
    // Theme preview (issue 358): the link token is exchanged for the session token, which reads
    // the draft (set with /__mock/theme-draft).
    case "/store/theme/preview/session":
      if (req.method !== "POST" || req.headers["x-theme-preview-token"] !== MOCK_LINK_TOKEN) {
        return json(res, 401, { type: "unauthorized", message: "Preview link expired" });
      }
      return json(res, 200, {
        token: MOCK_PREVIEW_TOKEN,
        expires_at: new Date(Date.now() + 30 * 60_000).toISOString(),
      });
    case "/store/theme/preview":
      if (req.headers["x-theme-preview-token"] !== MOCK_PREVIEW_TOKEN) {
        return json(res, 401, { type: "unauthorized", message: "Preview link expired" });
      }
      return json(res, 200, {
        theme: themeDraftNow,
        expires_at: new Date(Date.now() + 30 * 60_000).toISOString(),
      });
    case "/__mock/theme-draft": {
      let raw = "";
      req.on("data", (c) => (raw += c));
      req.on("end", () => {
        themeDraftNow = raw ? JSON.parse(raw) : null;
        json(res, 200, { ok: true });
      });
      return;
    }
    case "/store/settings/storefront":
      return json(res, 200, {
        storefront: {
          ...storefront,
          delivery: {
            ...storefront.delivery,
            ...feesNow,
            ...(freeOverNow === undefined ? {} : { free_over: freeOverNow }),
          },
          ...(homeBannersNow === undefined ? {} : { home_banners: homeBannersNow }),
          analytics: analyticsNow,
          demand: demandNow,
          listing: listingNow,
          theme: themeNow,
          campaign_pages: { campaigns: campaignsNow },
          ...paymentMarks(gatewaysNow),
        },
      });
    case "/store/offers/coupons":
      return json(res, 200, { coupons: couponsNow });
    case "/__mock/coupons": {
      let raw = "";
      req.on("data", (c) => (raw += c));
      req.on("end", () => {
        couponsNow = raw ? (JSON.parse(raw) as { coupons: unknown[] }).coupons : [];
        json(res, 200, { ok: true });
      });
      return;
    }
    case "/__mock/campaigns": {
      let raw = "";
      req.on("data", (c) => (raw += c));
      req.on("end", () => {
        type Row = Record<string, unknown> & { starts_in: number; ends_in: number };
        const rows = raw ? (JSON.parse(raw) as { campaigns: Row[] }).campaigns : [];
        const at = (s: number) => new Date(Date.now() + s * 1000).toISOString();
        campaignsNow = rows.map(({ starts_in, ends_in, ...c }) => ({
          ...c,
          startsAt: at(starts_in),
          endsAt: at(ends_in),
        }));
        json(res, 200, { ok: true });
      });
      return;
    }
    case "/__mock/gateways": {
      let raw = "";
      req.on("data", (c) => (raw += c));
      req.on("end", () => {
        gatewaysNow = raw ? (JSON.parse(raw) as GatewaySwitches) : GATEWAYS_ON;
        json(res, 200, { ok: true });
      });
      return;
    }
    case "/__mock/listing": {
      let raw = "";
      req.on("data", (c) => (raw += c));
      req.on("end", () => {
        listingNow = raw ? (JSON.parse(raw) as typeof listingNow) : { out_of_stock: "last" };
        json(res, 200, { ok: true });
      });
      return;
    }
    case "/__mock/waiting": {
      let raw = "";
      req.on("data", (c) => (raw += c));
      req.on("end", () => {
        if (!raw) waitingNow.clear();
        else {
          const { product, count } = JSON.parse(raw) as { product: string; count: number | null };
          waitingNow.set(product, count);
        }
        json(res, 200, { ok: true });
      });
      return;
    }
    case "/__mock/demand": {
      let raw = "";
      req.on("data", (c) => (raw += c));
      req.on("end", () => {
        demandNow = { ...storefront.demand, ...(raw ? JSON.parse(raw) : {}) };
        json(res, 200, { ok: true });
      });
      return;
    }
    case "/__mock/delivery": {
      let raw = "";
      req.on("data", (c) => (raw += c));
      req.on("end", () => {
        if (!raw) {
          freeOverNow = undefined;
          feesNow = {};
        } else {
          const body = JSON.parse(raw) as {
            free_over?: number | null;
            inside_dhaka?: number | null;
            outside_dhaka?: number | null;
          };
          if ("free_over" in body) freeOverNow = body.free_over ?? null;
          for (const k of ["inside_dhaka", "outside_dhaka"] as const) {
            if (k in body) feesNow[k] = body[k] ?? null;
          }
        }
        json(res, 200, { ok: true });
      });
      return;
    }
    case "/__mock/home-banners": {
      let raw = "";
      req.on("data", (c) => (raw += c));
      req.on("end", () => {
        homeBannersNow = raw ? JSON.parse(raw) : undefined;
        json(res, 200, { ok: true });
      });
      return;
    }
    // The 404 log (issue 517): the mock keeps what the storefront sent, and the e2e reads it back.
    case "/store/not-found": {
      if (req.method !== "POST") break;
      let raw = "";
      req.on("data", (c) => (raw += c));
      req.on("end", () => {
        notFoundReports.push(JSON.parse(raw || "{}"));
        json(res, 202, { ok: true });
      });
      return;
    }
    case "/__mock/not-found-reports":
      return json(res, 200, { reports: notFoundReports });
    // The Meta Conversions API relay (issue 558): the mock keeps what the storefront sent.
    case "/store/meta/events": {
      if (req.method !== "POST") break;
      let raw = "";
      req.on("data", (c) => (raw += c));
      req.on("end", () => {
        metaEvents.push(JSON.parse(raw || "{}"));
        res.writeHead(204).end();
      });
      return;
    }
    case "/__mock/meta-events":
      return json(res, 200, { events: metaEvents });
    case "/__mock/analytics": {
      let raw = "";
      req.on("data", (c) => (raw += c));
      req.on("end", () => {
        analyticsNow = { ...storefront.analytics, ...(raw ? JSON.parse(raw) : {}) };
        metaEvents = [];
        json(res, 200, { ok: true });
      });
      return;
    }
    case "/__mock/theme": {
      let raw = "";
      req.on("data", (c) => (raw += c));
      req.on("end", () => {
        themeNow = raw ? JSON.parse(raw) : null;
        json(res, 200, { ok: true });
      });
      return;
    }
    // The admin's 301 list (apps/backend GET /store/redirects): a plain rule, a chain, a loop
    // (the admin refuses loops; the storefront must still survive one) and a rule to the home page.
    case "/store/redirects":
      return json(res, 200, {
        redirects: [
          { from_path: "/old-cameras", to_path: "/cctv-camera" },
          // A comparison page's reverse order (issue 194): the backend saves it with the page.
          ...comparisons.map((c) => ({
            from_path: `/compare/${c.product_b}-vs-${c.product_a}`,
            to_path: c.path,
          })),
          { from_path: "/old-hikvision-4mp", to_path: "/hikvision-ipc2102-4mp" },
          { from_path: "/old-chain-a", to_path: "/old-chain-b" },
          { from_path: "/old-chain-b", to_path: "/old-chain-c" },
          { from_path: "/old-chain-c", to_path: "/cctv-camera/ip-camera" },
          { from_path: "/old-loop-a", to_path: "/old-loop-b" },
          { from_path: "/old-loop-b", to_path: "/old-loop-a" },
          { from_path: "/old-shop", to_path: "/" },
          // A page marked gone (issue 517): type 410, no target.
          { from_path: "/discontinued-camera", to_path: null, type: "410" },
          // A category rename (issue 1042), with the redirect of its brand landing page.
          { from_path: "/old-brand-land", to_path: "/display-media/new-brand-land" },
          {
            from_path: "/old-brand-land/hikvision",
            to_path: "/display-media/new-brand-land/hikvision",
          },
        ],
      });
    case "/store/filter-pages":
      return json(res, 200, { filter_pages: filterPages });
    case "/store/comparisons":
      return json(res, 200, { comparisons });
    case "/store/brands": {
      const list = [...new Map(products.map((p) => [p.brand.handle, p.brand])).values()].map(
        (b) => ({ ...b, content: brandContent[b.handle] ?? null }),
      );
      return json(res, 200, { brands: list, count: list.length, limit, offset });
    }
    // Meilisearch stand-in on the same port (mock/meili.ts): search-only key required.
    case "/indexes/products/search":
    case "/multi-search": {
      if (req.method !== "POST") break;
      if (!req.headers.authorization?.startsWith("Bearer ")) {
        return json(res, 401, { message: "missing key", code: "missing_authorization_header" });
      }
      let raw = "";
      req.on("data", (c) => (raw += c));
      req.on("end", () => {
        try {
          const body = JSON.parse(raw || "{}");
          if (url.pathname === "/indexes/products/search") return json(res, 200, search(body));
          const queries = (body as { queries: (SearchBody & { indexUid: string })[] }).queries;
          if (queries.some((q) => q.indexUid !== "products")) throw new Error("unknown index");
          json(res, 200, { results: queries.map((q) => ({ indexUid: q.indexUid, ...search(q) })) });
        } catch (err) {
          json(res, 400, { message: (err as Error).message, code: "invalid_search_filter" });
        }
      });
      return;
    }
  }
  // Bulk prices (issue 905): one camera (prod_27) has them.
  const bulkFor = /^\/store\/products\/([^/]+)\/quantity-prices$/.exec(url.pathname);
  if (bulkFor) {
    const variant = products.find((p) => p.id === bulkFor[1])?.variants[0];
    const amount = variant?.calculated_price.calculated_amount;
    return json(res, 200, {
      quantity_prices:
        variant && amount && bulkFor[1] === "prod_27"
          ? [
              {
                variant_id: variant.id,
                tiers: [
                  { min_quantity: 1, max_quantity: 4, amount },
                  { min_quantity: 5, max_quantity: 9, amount: amount - 5 },
                  { min_quantity: 10, max_quantity: null, amount: amount - 10 },
                ],
              },
            ]
          : [],
    });
  }
  // Price history (issue 905): prod_27 has four recorded prices (the lowest 40 days ago),
  // prod_14 a single point (no chart), every other product none.
  const historyFor = /^\/store\/products\/([^/]+)\/price-history$/.exec(url.pathname);
  if (historyFor) {
    const variant = products.find((p) => p.id === historyFor[1])?.variants[0];
    const amount = variant?.calculated_price.calculated_amount ?? 0;
    const at = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
    const byProduct: Record<string, { at: string; amount: number }[]> = {
      prod_27: [
        { at: at(200), amount: amount + 900 },
        { at: at(120), amount: amount + 550 },
        { at: at(40), amount: amount - 450 },
        { at: at(10), amount },
      ],
      prod_14: [{ at: at(3), amount }],
    };
    const points = byProduct[historyFor[1]!];
    return json(res, 200, {
      price_history: variant && points ? [{ variant_id: variant.id, points }] : [],
    });
  }
  // Brand hub best-sellers (issue 165): ranked handles only; unknown brand 404.
  const bestFor = /^\/store\/brands\/([^/]+)\/best-sellers$/.exec(url.pathname);
  if (bestFor) {
    const handle = decodeURIComponent(bestFor[1]!);
    if (!products.some((p) => p.brand.handle === handle)) {
      return json(res, 404, { message: "Brand not found" });
    }
    return json(res, 200, { products: brandBestSellers[handle] ?? [] });
  }
  // Facet definitions (§1.3) + real latest price update timestamp (issue 976).
  const facetsFor = /^\/store\/categories\/([^/]+)\/facets$/.exec(url.pathname);
  if (facetsFor) {
    const handle = decodeURIComponent(facetsFor[1]!);
    const cat = categories.find((c) => c.handle === handle);
    if (cat) {
      const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
      const updatedByHandle: Record<string, string | null> = {
        "cctv-camera": daysAgo(0),
        "ip-camera": daysAgo(0),
        recorder: daysAgo(3),
        nvr: daysAgo(3),
        accessories: daysAgo(45),
        "cable-connectors": daysAgo(45),
      };
      return json(res, 200, {
        category: { id: cat.id, handle: cat.handle },
        facets: categoryFacets[handle] ?? [],
        prices_updated_at: updatedByHandle[handle] ?? null,
      });
    }
  }
  // Product reviews and questions with their test hooks (reviews.ts, issue 903).
  if (
    /^\/(store\/products\/[^/]+\/(reviews|questions)|__mock\/(reviews|questions))/.test(
      url.pathname,
    )
  ) {
    return void handleReviews(req, res, url).then((done) => {
      if (!done) json(res, 404, { type: "not_found", message: `${url.pathname} not found` });
    });
  }
  // Carts, shipping options, payment sessions, complete and orders (carts.ts). A builder
  // package is priced by builder.ts, only while the theme switches the builder on (issue 594).
  const builderOnNow =
    (themeNow as { flags?: { package_builder?: unknown } } | null)?.flags?.package_builder === true;
  // Store pickup follows the published theme's `store_pickup` (issue 1434; unset = on).
  const pickupOnNow =
    (themeNow as { flags?: { store_pickup?: unknown } } | null)?.flags?.store_pickup !== false;
  if (
    handleCarts(
      req,
      res,
      url,
      (source) => (builderOnNow ? packageForCart(source) : null),
      pickupOnNow,
      (id) => stockNow.get(id),
    )
  )
    return;
  // Customer register / login / reset (phonepass, #213 contract) and /store/customers (auth.ts).
  if (handleAuth(req, res, url)) return;
  // The "stop these emails" link (email-opt-out.ts, issue 1738).
  if (handleEmailOptOut(req, res, url)) return;
  // The public waiting count of a sold-out product (issue 817): a number or null, nothing else.
  const waiting = /^\/store\/demand\/waiting\/([^/]+)$/.exec(url.pathname);
  if (waiting && req.method === "GET") {
    return json(res, 200, { count: waitingNow.get(decodeURIComponent(waiting[1]!)) ?? null });
  }
  // The signed-in customer's own alerts and requests (demand.ts, issue 925).
  if (handleOwnDemand(req, res, url)) return;
  // The signed-in customer's wishlist (wishlist.ts, issue 196).
  const readJson = () =>
    new Promise<Record<string, unknown>>((resolve) => {
      let raw = "";
      req.on("data", (c) => (raw += c));
      req.on("end", () => resolve(JSON.parse(raw || "{}") as Record<string, unknown>));
    });
  if (handleWishlist(req, res, url, readJson)) return;
  // The package builder (builder.ts, issue 582): on only while the published theme switches it on,
  // or for an admin previewing a draft that does (the preview session token, issue 1423).
  const draftBuilderOn =
    req.headers["x-theme-preview-token"] === MOCK_PREVIEW_TOKEN &&
    (themeDraftNow as { flags?: { package_builder?: unknown } } | null)?.flags?.package_builder ===
      true;
  const builderOn =
    draftBuilderOn ||
    (themeNow as { flags?: { package_builder?: unknown } } | null)?.flags?.package_builder === true;
  if (
    handleBuilder(req, res, url, builderOn, json, (id) => stockNow.get(id)?.stock_state === "out")
  )
    return;
  // Saved packages and quotations of the signed-in customer (builder-account.ts, issue 925).
  if (handleBuilderAccount(req, res, url, builderOn, json, readJson)) return;
  // Demand store routes (#685): always 201 {ok: true}, no ids or numbers. Like the backend's
  // strict validators, unknown keys get a 400. A name or email starting with "fail" gets a 503,
  // so the storefront's failure state can be tested.
  // The contact form (#248) is checked the same way (POST /store/contact).
  const demandKeys: Record<string, string[]> = {
    "/store/contact": [
      "name",
      "phone",
      "email",
      "topic",
      "order_number",
      "message",
      "locale",
      "attachment",
      "website",
    ],
    "/store/demand/alerts": ["variant_id", "email", "phone", "locale", "website"],
    "/store/demand/price-alerts": ["variant_id", "email", "target_amount", "locale", "website"],
    "/store/demand/requests": [
      "variant_id",
      "product_id",
      "product_text",
      "quantity",
      "name",
      "phone",
      "email",
      "note",
      "locale",
      "website",
    ],
  };
  const allowed = demandKeys[url.pathname];
  if (req.method === "POST" && allowed) {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      const body = JSON.parse(raw || "{}") as Record<string, unknown>;
      const unknown = Object.keys(body).filter((k) => !allowed.includes(k));
      if (unknown.length) {
        return json(res, 400, { type: "invalid_data", message: `unknown keys: ${unknown}` });
      }
      if (/^fail/i.test(String(body.name ?? body.email ?? ""))) {
        return json(res, 503, { type: "unavailable", message: "mock failure" });
      }
      // Like the backend (`assertDemandOn`, #323): the form is refused while its switch is off.
      if (url.pathname === "/store/demand/requests" && demandNow.product_requests === false) {
        return json(res, 400, {
          type: "not_allowed",
          message: "Product requests are turned off for this shop",
        });
      }
      recordDemand(req, url.pathname, body);
      json(
        res,
        201,
        url.pathname === "/store/contact"
          ? { ok: true, ticket_number: "C-2026-00001" }
          : { ok: true },
      );
    });
    return;
  }
  return json(res, 404, { type: "not_found", message: `${url.pathname} not found` });
}
