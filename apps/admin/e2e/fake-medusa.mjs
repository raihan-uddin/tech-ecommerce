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
// Stock counts (issue 2317): one stock item behind the product's variant, three locations.
const ITEM_ID = "iitem_01JG3Z8Q4W5E6R7T8Y9W0V1K01";
const LOCATIONS = [
  { id: "sloc_01JG3Z8Q4W5E6R7T8Y9W0V1M01", name: "Agargaon showroom", sells: true },
  { id: "sloc_01JG3Z8Q4W5E6R7T8Y9W0V1M02", name: "Uttara showroom", sells: true },
  { id: "sloc_01JG3Z8Q4W5E6R7T8Y9W0V1M03", name: "Service room", sells: false },
];
const freshStock = () => ({
  // Where this staff member may change stock (the API's `editable`, with `stock.edit`).
  own: [LOCATIONS[0].id],
  kit: false,
  levels: {
    [LOCATIONS[0].id]: { stocked: 8, reserved: 2 },
    [LOCATIONS[1].id]: { stocked: 4, reserved: 0 },
    [LOCATIONS[2].id]: { stocked: 3, reserved: 0 },
  },
});
let stock = freshStock();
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
    variants: [
      {
        id: "variant_01JG3Z8Q4W5E6R7T8Y9W0V1V01",
        sku: "DC-4MP-01",
        manage_inventory: true,
        inventory_items: [{ inventory_item_id: ITEM_ID, required_quantity: 1 }],
      },
    ],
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
    stock = freshStock();
    gaps = { no_price: false, no_category: false, stock_not_counted: false };
    slowMs = 0;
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
  if (req.method === "POST" && url.pathname === "/fake/slow") {
    slowMs = JSON.parse(raw).ms;
    return send(res, 204);
  }
  // The product's stock: `manage_inventory`, `kit`, `missed`, `items` (false: no stock item
  // linked), `own` locations, `levels` (replaced whole).
  if (req.method === "POST" && url.pathname === "/fake/stock") {
    const next = JSON.parse(raw);
    if ("manage_inventory" in next) product.variants[0].manage_inventory = next.manage_inventory;
    // A bundle: two units of the one item make one sold.
    if ("kit" in next) product.variants[0].inventory_items[0].required_quantity = next.kit ? 2 : 1;
    if (next.items === false) product.variants[0].inventory_items = [];
    stock = { ...stock, ...next };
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
  const stockAnswer = stockRoutes(req.method, url, body);
  if (stockAnswer) return send(res, stockAnswer[0], stockAnswer[1]);
  const other = url.pathname.match(/^\/admin\/products\/([\w-]+)$/);
  // A product id the fake does not hold, as Medusa: not found.
  if (other && other[1].endsWith("404")) return send(res, 404, { message: "not found" });
  if (other && req.method === "GET") return send(res, 200, { product: { id: other[1] } });
  if (other && req.method === "POST") {
    return send(res, 200, { product: { id: other[1], title: body.title } });
  }

  send(res, 404, { message: "not found" });
});

const may = (key) => me.permissions.includes(key);

/** The stock routes as the API answers them (backend lib/stock-by-location.ts, stock-edit-check.ts). */
function stockRoutes(method, url, body) {
  const variant = product.variants[0];
  if (method === "GET" && url.pathname === "/admin/stock-by-location") {
    if (!may("stock.view")) return [403, { message: "forbidden" }];
    const q = (url.searchParams.get("q") ?? "").toLowerCase();
    const levels = stock.kit
      ? Object.fromEntries(
          Object.entries(stock.levels).map(([id, l]) => [
            id,
            { stocked: Math.floor(l.stocked / 2), reserved: Math.floor(l.reserved / 2) },
          ]),
        )
      : stock.levels;
    const free = LOCATIONS.filter((l) => l.sells && levels[l.id]).map(
      (l) => levels[l.id].stocked - levels[l.id].reserved,
    );
    const best = Math.max(0, ...free);
    const rows =
      // `missed`: the name search does not find the product (another product's rows only).
      variant.manage_inventory && !stock.missed && product.title.toLowerCase().includes(q)
        ? [
            {
              variant_id: variant.id,
              product_id: product.id,
              product_title: product.title,
              variant_title: null,
              sku: variant.sku,
              inventory_item_id: stock.kit ? null : ITEM_ID,
              levels,
              available: free.reduce((a, b) => a + b, 0),
              status: best >= 4 ? "in" : best > 0 ? "low" : "out",
            },
          ]
        : [];
    return [
      200,
      {
        locations: LOCATIONS.map((l) => ({
          ...l,
          skus_in_stock: 0,
          editable: may("stock.edit") && stock.own.includes(l.id),
        })),
        rows,
        count: rows.length,
        offset: 0,
        limit: 100,
      },
    ];
  }
  const level = url.pathname.match(
    /^\/admin\/inventory-items\/(iitem_\w+)\/location-levels(?:\/(sloc_\w+))?$/,
  );
  if (method === "POST" && level) {
    const location = level[2] ?? body.location_id;
    if (!may("stock.edit") || !stock.own.includes(location)) {
      return [403, { message: "forbidden" }];
    }
    const q = body.stocked_quantity;
    if (!Number.isInteger(q) || q < 0 || q > 1_000_000) return [400, { message: "quantity" }];
    if (level[2]) {
      const now = stock.levels[location];
      if (!now) return [404, { message: "no level" }];
      if ("expected_quantity" in body && body.expected_quantity !== now.stocked) {
        return [
          409,
          { message: `This stock changed while you were editing: it is now ${now.stocked}.` },
        ];
      }
      now.stocked = q;
      log.push(`audit stock.adjust ${location} ${q}`);
      return [200, { inventory_item: { id: ITEM_ID } }];
    }
    stock.levels = { ...stock.levels, [location]: { stocked: q, reserved: 0 } };
    log.push(`audit stock.adjust ${location} ${q}`);
    return [200, { inventory_item: { id: ITEM_ID } }];
  }
  const variantPath = `/admin/products/${product.id}/variants/${variant.id}`;
  if (method === "POST" && url.pathname === variantPath) {
    if (!may("catalogue.edit") || !may("stock.edit")) return [403, { message: "forbidden" }];
    if ("manage_inventory" in body) variant.manage_inventory = body.manage_inventory;
    // As Medusa's update workflow: switching on makes a stock item only when none is linked, and
    // a new item is at no location yet.
    if (body.manage_inventory === true && !variant.inventory_items.length) {
      variant.inventory_items = [{ inventory_item_id: ITEM_ID, required_quantity: 1 }];
      stock.levels = {};
    }
    return [200, { product }];
  }
  return null;
}

server.listen(port, "127.0.0.1");
