import { createServer } from "node:http";

const port = Number(process.env.PORT ?? 4011);
const log = [];
/** Scripted answers for the next matching requests (e2e/states.spec.ts). */
let overrides = [];
/** Headers of the last request per path, to check what the app sends. */
const seenHeaders = new Map();
/** Bodies of the last write per path. */
const bodies = new Map();
const rightEmail = "staff@example.com";

// The product screen (issue 2313): one product the e2e reads and changes.
const PRODUCT_ID = "prod_01JG3Z8Q4W5E6R7T8Y9W0V1A2P";
const BRANDS = [
  { id: "brand_01JG3Z8Q4W5E6R7T8Y9W0V1B01", name: "Acme Vision" },
  { id: "brand_01JG3Z8Q4W5E6R7T8Y9W0V1B02", name: "Bolt Networks" },
  { id: "brand_01JG3Z8Q4W5E6R7T8Y9W0V1B03", name: "Clearview" },
];
const CATEGORIES = [
  { id: "pcat_01JG3Z8Q4W5E6R7T8Y9W0V1C01", name: "Security", parent_category_id: null },
  {
    id: "pcat_01JG3Z8Q4W5E6R7T8Y9W0V1C02",
    name: "Cameras",
    parent_category_id: "pcat_01JG3Z8Q4W5E6R7T8Y9W0V1C01",
  },
  {
    id: "pcat_01JG3Z8Q4W5E6R7T8Y9W0V1C03",
    name: "Dome",
    parent_category_id: "pcat_01JG3Z8Q4W5E6R7T8Y9W0V1C02",
  },
  { id: "pcat_01JG3Z8Q4W5E6R7T8Y9W0V1C04", name: "Networking", parent_category_id: null },
];
// A 1×1 PNG for the product photo.
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);
const DEFAULT_ME = {
  role: "sales",
  permissions: ["orders.view"],
  hidden_menu: ["/settings/users"],
};
let me = DEFAULT_ME;
let product = freshProduct();
let gaps = { no_price: false, no_category: false, stock_not_counted: false };
/** `/fake/slow {ms}`: each product write answers this much later. */
let slowMs = 0;

function freshProduct() {
  return {
    id: PRODUCT_ID,
    title: "Dome Camera 4MP",
    handle: "dome-camera-4mp",
    status: "draft",
    description: "A 4 MP dome camera for indoor use.",
    thumbnail: `http://127.0.0.1:${port}/fake/photo.png`,
    updated_at: "2026-12-30T10:00:00.000Z",
    variants: [{ id: "variant_01JG3Z8Q4W5E6R7T8Y9W0V1V01", sku: "DC-4MP-01" }],
    categories: [{ id: CATEGORIES[2].id, name: CATEGORIES[2].name }],
    brand: { ...BRANDS[0] },
  };
}

/** Each change moves `updated_at` on, as Medusa's does. */
function touch() {
  product.updated_at = new Date(Date.parse(product.updated_at) + 60_000).toISOString();
}

/** Only the top-level fields asked for (`fields=id,updated_at`), as Medusa answers. */
function pick(fields) {
  if (!fields) return product;
  const top = new Set(fields.split(",").map((f) => f.split(".")[0]));
  return Object.fromEntries(Object.entries(product).filter(([k]) => top.has(k)));
}
const rightPassword = "right-password";

// --- Catalogue → Prices (issue 2319) -----------------------------------------------------------
// Switched on with `/fake/prices`, so the other screens keep their overview. Each variant holds
// "Price BDT" (shop), "Price Bangladesh" (region) and call for price, as #2311's rule reads them.
let pricesOn = false;
const pv = (id, title, sku, shop, extra = {}) => ({
  id,
  title,
  sku,
  shop,
  region: null,
  cfp: false,
  cost: null,
  ...extra,
});
function freshPriceCatalogue() {
  const products = [
    {
      id: "prod_01JG3Z8Q4W5E6R7T8Y9W0VP001",
      title: "Acme Dome 4MP",
      brand_id: BRANDS[0].id,
      variants: [
        pv("variant_01JG3Z8Q4W5E6R7T8Y9W0VP101", "Default", "PR-DOME-4", 5000, {
          region: 4500,
          cost: 4000,
        }),
      ],
    },
    {
      id: "prod_01JG3Z8Q4W5E6R7T8Y9W0VP002",
      title: "Bolt Bullet range",
      brand_id: BRANDS[1].id,
      variants: [
        pv("variant_01JG3Z8Q4W5E6R7T8Y9W0VP201", "2 MP", "PR-BUL-2", 3000, { cost: 2000 }),
        pv("variant_01JG3Z8Q4W5E6R7T8Y9W0VP202", "4 MP", "PR-BUL-4", 3500, { cost: 2500 }),
      ],
    },
    {
      id: "prod_01JG3Z8Q4W5E6R7T8Y9W0VP003",
      title: "Clearview Recorder 16",
      brand_id: BRANDS[2].id,
      variants: [
        pv("variant_01JG3Z8Q4W5E6R7T8Y9W0VP301", "Default", "PR-NVR-16", null, { cfp: true }),
      ],
    },
    {
      id: "prod_01JG3Z8Q4W5E6R7T8Y9W0VP004",
      title: "Clearview Cable",
      brand_id: BRANDS[2].id,
      variants: [pv("variant_01JG3Z8Q4W5E6R7T8Y9W0VP401", "Default", "PR-CBL-1", null)],
    },
    // Enough more for a second page of 50 products.
    ...Array.from({ length: 52 }, (_, i) => {
      const n = String(i + 1).padStart(2, "0");
      return {
        id: `prod_01JG3Z8Q4W5E6R7T8Y9W0VPX${n}`,
        title: `Patch cord ${n}`,
        brand_id: null,
        variants: [
          pv(`variant_01JG3Z8Q4W5E6R7T8Y9W0VPX${n}`, "Default", `PR-PC-${n}`, 150, { cost: 100 }),
        ],
      };
    }),
  ];
  return products;
}
let priceCatalogue = freshPriceCatalogue();
const allVariants = () => priceCatalogue.flatMap((p) => p.variants);
/** GET /admin/variants/:id/pricing: what customers pay is the region price when set (#2311). */
function pricingOf(v) {
  const body = {
    variant_id: v.id,
    amount: v.cfp ? null : (v.region ?? v.shop),
    shop_amount: v.cfp ? null : v.shop,
    region_amount: v.cfp ? null : v.region,
    card_amount: null,
    call_for_price: v.cfp,
    price_updated_at: null,
  };
  if (me.permissions.includes("cost.view")) {
    body.cost_amount = v.cost;
    body.min_margin_pct = 20;
  }
  return { pricing: body };
}
/** The Prices screen's routes, or null when the request is not one of them. */
function pricesRoute(req, url, body) {
  if (!pricesOn) return null;
  const has = (k) => me.permissions.includes(k);
  if (req.method === "GET" && url.pathname === "/admin/products-overview") {
    const q = (url.searchParams.get("q") ?? "").toLowerCase();
    const brand = url.searchParams.get("brand");
    const noPrice = (url.searchParams.get("also") ?? "").split(",").includes("no_price");
    const hit = priceCatalogue.filter(
      (p) =>
        (!q ||
          p.title.toLowerCase().includes(q) ||
          p.variants.some((v) => v.sku.toLowerCase().includes(q))) &&
        (!brand || p.brand_id === brand) &&
        (!noPrice || p.variants.some((v) => v.shop === null && !v.cfp)),
    );
    const limit = Number(url.searchParams.get("limit") ?? 50);
    const offset = Number(url.searchParams.get("offset") ?? 0);
    return [
      200,
      {
        products: hit
          .slice(offset, offset + limit)
          .map((p) => ({ id: p.id, title: p.title, thumbnail: null, brand_id: p.brand_id })),
        count: hit.length,
        counts: { all: priceCatalogue.length },
        stock: false,
        prices: has("prices.view"),
      },
    ];
  }
  if (req.method === "GET" && url.pathname === "/admin/products") {
    const ids = url.searchParams.getAll("id[]");
    return [
      200,
      {
        products: priceCatalogue
          .filter((p) => ids.includes(p.id))
          .map((p) => ({
            id: p.id,
            variants: p.variants.map(({ id, title, sku }) => ({ id, title, sku })),
          })),
      },
    ];
  }
  const m = url.pathname.match(/^\/admin\/variants\/(variant_\w+)\/(pricing|shop-price)$/);
  const v = m && allVariants().find((x) => x.id === m[1]);
  if (!m) return null;
  if (!v) return [404, { message: "Variant not found" }];
  if (!has("prices.view")) return [403, { message: "no" }];
  if (m[2] === "pricing" && req.method === "GET") return [200, pricingOf(v)];
  if (m[2] === "pricing" && req.method === "POST") {
    if (!has("prices.edit")) return [403, { message: "no" }];
    v.cfp = body.call_for_price === true;
    if (v.cfp) {
      v.shop = null;
      v.region = null;
    }
    return [200, pricingOf(v)];
  }
  if (m[2] === "shop-price" && req.method === "POST") {
    if (!has("prices.edit") || !has("catalogue.edit")) return [403, { message: "no" }];
    const amount = body.amount;
    if (!Number.isInteger(amount) || amount <= 0 || amount > 100_000_000) {
      return [400, { message: "The price must be a whole number of taka above 0." }];
    }
    if (v.cfp) return [400, { message: "Call for price is on for this variant." }];
    v.shop = amount;
    if (body.remove_region) v.region = null;
    return [200, pricingOf(v)];
  }
  return null;
}
// --- end Catalogue → Prices ------------------------------------------------------------------

function token(claims) {
  const part = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${part({ alg: "none", typ: "JWT" })}.${part(claims)}.sig`;
}

function send(res, status, body, extra) {
  const payload = body === undefined ? "" : JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json",
    ...extra,
  });
  res.end(payload);
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", "http://127.0.0.1");
  log.push(`${req.method} ${url.pathname}`);
  if (req.method === "GET" && url.pathname === "/health") return send(res, 200, { ok: true });
  if (req.method === "GET" && url.pathname === "/log") return send(res, 200, log);
  if (req.method === "POST" && url.pathname === "/log/reset") {
    log.length = 0;
    overrides = [];
    seenHeaders.clear();
    bodies.clear();
    me = DEFAULT_ME;
    product = freshProduct();
    gaps = { no_price: false, no_category: false, stock_not_counted: false };
    slowMs = 0;
    pricesOn = false;
    priceCatalogue = freshPriceCatalogue();
    return send(res, 204);
  }
  if (req.method === "GET" && url.pathname === "/fake/headers") {
    return send(res, 200, seenHeaders.get(url.searchParams.get("path")) ?? null);
  }

  if (req.method === "GET" && url.pathname === "/fake/body") {
    return send(res, 200, bodies.get(url.searchParams.get("path")) ?? null);
  }
  if (req.method === "GET" && url.pathname === "/fake/photo.png") {
    res.writeHead(200, { "content-type": "image/png" });
    return res.end(PNG);
  }
  if (req.method === "GET" && url.pathname === "/fake/state") return send(res, 200, product);
  // Someone else changes the product meanwhile.
  if (req.method === "POST" && url.pathname === "/fake/product/touch") {
    product.title = `${product.title} (changed)`;
    touch();
    return send(res, 204);
  }

  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const raw = Buffer.concat(chunks).toString("utf8");
  if (req.method === "POST" && url.pathname === "/fake/answer") {
    overrides.push({ skip: 0, ...JSON.parse(raw) });
    return send(res, 204);
  }
  // Until the next reset: who is signed in, and what the overview says is missing.
  if (req.method === "POST" && url.pathname === "/fake/me") {
    me = JSON.parse(raw);
    return send(res, 204);
  }
  // Catalogue → Prices (issue 2319): its own catalogue, and a look at a variant's prices.
  if (req.method === "POST" && url.pathname === "/fake/prices") {
    pricesOn = true;
    return send(res, 204);
  }
  if (req.method === "GET" && url.pathname === "/fake/prices/variant") {
    return send(res, 200, allVariants().find((v) => v.id === url.searchParams.get("id")) ?? null);
  }
  if (req.method === "POST" && url.pathname === "/fake/slow") {
    slowMs = JSON.parse(raw).ms;
    return send(res, 204);
  }
  if (req.method === "POST" && url.pathname === "/fake/gaps") {
    gaps = { ...gaps, ...JSON.parse(raw) };
    return send(res, 204);
  }
  seenHeaders.set(url.pathname, { ...req.headers, "x-body-length": String(raw.length) });
  const scripted = overrides.find((o) => o.method === req.method && o.path === url.pathname);
  if (scripted) {
    if (scripted.skip > 0) scripted.skip -= 1;
    else {
      overrides = overrides.filter((o) => o !== scripted);
      if (scripted.delayMs) await new Promise((r) => setTimeout(r, scripted.delayMs));
      if (scripted.close) return req.socket.destroy();
      return send(res, scripted.status, scripted.body);
    }
  }
  let body = {};
  if (raw) {
    try {
      body = JSON.parse(raw);
    } catch {
      body = {};
    }
  }

  if (req.method === "POST" && url.pathname === "/auth/user/emailpass") {
    if (body.email === rightEmail && body.password === rightPassword) {
      return send(res, 200, {
        token: token({ iat: Math.floor(Date.now() / 1000), actor_id: "user_1" }),
      });
    }
    return send(res, 401, { message: "User with this email does not exist" });
  }

  if (req.method === "POST" && url.pathname === "/auth/token/refresh") {
    return send(res, 200, {
      token: token({ iat: Math.floor(Date.now() / 1000), actor_id: "user_1" }),
    });
  }

  if (req.method === "POST" && url.pathname === "/auth/session") {
    // As in production: the session cookie is Secure, so it is set only on a request marked https.
    const https = req.headers["x-forwarded-proto"] === "https";
    return send(
      res,
      200,
      { user: { id: "user_1" } },
      https ? { "set-cookie": "connect.sid=test-session; Path=/; HttpOnly; Secure" } : {},
    );
  }

  if (req.method === "DELETE" && url.pathname === "/auth/session") {
    const cookie = req.headers.cookie ?? "";
    if (!cookie.includes("connect.sid=test-session"))
      return send(res, 401, { message: "no session" });
    return send(res, 200, {});
  }

  if (req.method === "GET" && url.pathname === "/admin/me/permissions") {
    const auth = req.headers.authorization ?? "";
    if (!auth.startsWith("Bearer ")) return send(res, 401, { message: "unauthorized" });
    return send(res, 200, me);
  }

  const bearer = (req.headers.authorization ?? "").startsWith("Bearer ");
  if (url.pathname.startsWith("/admin/") && !bearer) {
    return send(res, 401, { message: "unauthorized" });
  }
  if (req.method === "POST" && url.pathname === "/admin/uploads") {
    if (!(req.headers["content-type"] ?? "").startsWith("multipart/form-data")) {
      return send(res, 415, { message: "Send the request body as JSON." });
    }
    return send(res, 200, { files: [{ id: "file_1", url: "https://media.example/a.png" }] });
  }
  if (req.method === "POST") bodies.set(url.pathname, body);
  const priced = pricesRoute(req, url, body);
  if (priced) return send(res, priced[0], priced[1]);
  if (url.pathname === `/admin/products/${PRODUCT_ID}`) {
    if (req.method === "POST") {
      if (slowMs) await new Promise((r) => setTimeout(r, slowMs));
      // #2325: a save made from an older version is refused and writes nothing.
      const expected = body.additional_data?.expected_updated_at;
      if (expected !== undefined && expected !== product.updated_at) {
        return send(res, 409, {
          type: "conflict",
          code: "product_changed",
          message: "This product was changed meanwhile.",
          updated_at: product.updated_at,
        });
      }
      for (const key of ["title", "description", "handle", "status"]) {
        if (key in body) product[key] = body[key];
      }
      if (Array.isArray(body.categories)) {
        product.categories = body.categories.map(({ id }) => {
          const c = CATEGORIES.find((x) => x.id === id);
          return { id, name: c?.name ?? id };
        });
      }
      if (body.additional_data && "brand_id" in body.additional_data) {
        const id = body.additional_data.brand_id;
        product.brand = id ? { ...BRANDS.find((b) => b.id === id) } : null;
      }
      touch();
    }
    return send(res, 200, { product: pick(url.searchParams.get("fields")) });
  }
  if (req.method === "GET" && url.pathname === "/admin/products-overview") {
    // As the real route: q is at most 100 characters.
    if ((url.searchParams.get("q") ?? "").length > 100) return send(res, 400, { message: "q" });
    // `/fake/gaps {no_row: true}`: the search does not find the product.
    if (gaps.no_row) return send(res, 200, { products: [], count: 0 });
    return send(res, 200, {
      products: [{ id: PRODUCT_ID, ...gaps, no_category: product.categories.length === 0 }],
      count: 1,
    });
  }
  if (req.method === "GET" && url.pathname === "/admin/brands") {
    const q = (url.searchParams.get("q") ?? "").toLowerCase();
    const found = BRANDS.filter((b) => b.name.toLowerCase().includes(q));
    return send(res, 200, { brands: found, count: found.length });
  }
  if (req.method === "GET" && url.pathname === "/admin/product-categories") {
    return send(res, 200, { product_categories: CATEGORIES, count: CATEGORIES.length });
  }
  const other = url.pathname.match(/^\/admin\/products\/([\w-]+)$/);
  // A product id the fake does not hold, as Medusa: not found.
  if (other && other[1].endsWith("404")) return send(res, 404, { message: "not found" });
  if (other && req.method === "GET") return send(res, 200, { product: { id: other[1] } });
  if (other && req.method === "POST") {
    return send(res, 200, { product: { id: other[1], title: body.title } });
  }

  send(res, 404, { message: "not found" });
});

server.listen(port, "127.0.0.1");
