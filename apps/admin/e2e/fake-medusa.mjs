import { createHash } from "node:crypto";
import { createServer } from "node:http";
import {
  promotionsRoute,
  promotionsState,
  resetPromotions,
  setPromotionsFake,
} from "./fake-promotions.mjs";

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
const VARIANT_ID = "variant_01JG3Z8Q4W5E6R7T8Y9W0V1V01";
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
  slowMs: 0,
  // The stock items counting was switched off with: they come back when it is switched on.
  unlinked: [],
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
// The media library (issue 2315): one of them is already on the product.
const photo = (name) => `http://127.0.0.1:${port}/fake/${name}.png`;
const MEDIA = [
  { id: "med_01", url: photo("photo"), filename: "dome-front.png" },
  { id: "med_02", url: photo("lib-side"), filename: "dome-side.png" },
  { id: "med_03", url: photo("lib-box"), filename: "dome-box.png" },
];
let uploads = 0;
let me = DEFAULT_ME;
// GET /admin/login-brand (issue 2369), before sign-in; `/fake/brand` replaces it.
const DEFAULT_BRAND = {
  name: "Test Shop",
  logo_url: null,
  logo_dark_url: null,
  password_min_length: 12,
};
let brand = DEFAULT_BRAND;
let product = freshProduct();

// --- Specifications (issue 2316): the attributes route and the details route. ---
const opt = (...values) => values.map((value) => ({ value, label: { en: value, bn: value } }));
const ATTRIBUTES = [
  {
    id: "attr_res",
    key: "resolution",
    label: { en: "Resolution" },
    type: "enum",
    unit: null,
    options: opt("2MP", "4MP", "8MP"),
  },
  {
    id: "attr_ir",
    key: "ir_range",
    label: { en: "IR range" },
    type: "number",
    unit: "m",
    options: null,
  },
  {
    id: "attr_audio",
    key: "audio",
    label: { en: "Audio" },
    type: "boolean",
    unit: null,
    options: null,
  },
  {
    id: "attr_feat",
    key: "smart_features",
    label: { en: "Smart features" },
    type: "enum_multi",
    unit: null,
    options: opt("Human detection", "Line crossing"),
  },
  {
    id: "attr_housing",
    key: "housing",
    label: { en: "Housing" },
    type: "text",
    unit: null,
    options: null,
  },
  {
    id: "attr_uplink",
    key: "uplink_ports",
    label: { en: "Uplink ports" },
    type: "number",
    unit: null,
    options: null,
  },
];
const DOOR = [
  {
    id: "attr_door",
    key: "door_part",
    label: { en: "Door part" },
    type: "enum",
    unit: null,
    options: opt("lock", "bracket"),
  },
];
function freshValues() {
  return {
    attr_res: { value_text: "4MP" },
    attr_ir: { value_number: 30 },
    attr_audio: { value_bool: false },
    attr_feat: { value_list: ["Human detection"] },
  };
}
let attrValues = freshValues();
/** `/fake/door-product`: the product has a door value, so its door fields are listed. */
let doorProduct = false;

function attributesAnswer() {
  const mayEditDoor = me.permissions.includes("builder.edit");
  const attributes = doorProduct ? [...ATTRIBUTES, ...DOOR] : ATTRIBUTES;
  return {
    attributes,
    door_attributes: doorProduct || !mayEditDoor ? [] : DOOR,
    read_only: doorProduct && !mayEditDoor ? DOOR.map((d) => d.id) : [],
    values: Object.entries(attrValues).map(([attribute_id, v]) => ({
      attribute_id,
      value_text: null,
      value_list: null,
      value_number: null,
      value_bool: null,
      ...v,
    })),
    version: attrVersion(), // Issue 2355: the stored values' version.
  };
}

/** As toTypedValue: a 400 that names the attribute, and nothing changes. */
function setAttributes(values) {
  const next = {};
  for (const { attribute_id, value } of values) {
    const a = [...ATTRIBUTES, ...DOOR].find((x) => x.id === attribute_id);
    if (!a) return `Unknown attribute: ${attribute_id}`;
    const bad = (why) => `Attribute "${a.key}" (${a.type}): ${JSON.stringify(value)} ${why}`;
    const listed = (v) => !a.options || a.options.some((o) => o.value === v);
    if (a.type === "number") {
      if (typeof value !== "number") return bad("must be a number");
      if (a.key === "uplink_ports" && !(Number.isInteger(value) && value >= 0 && value <= 8)) {
        return `uplink_ports must be a whole number from 0 to 8; got ${value}`;
      }
      // The fake's own server-only rule, for a refusal the screen cannot foresee.
      if (a.key === "ir_range" && value > 500) return bad("is too far");
      next[attribute_id] = { value_number: value };
    } else if (a.type === "boolean") next[attribute_id] = { value_bool: value };
    else if (a.type === "enum_multi") {
      if (!value.every(listed)) return bad("is not one of the options");
      next[attribute_id] = { value_list: value };
    } else {
      if (!listed(value)) return bad("is not one of the options");
      next[attribute_id] = { value_text: value };
    }
  }
  attrValues = next;
  return null;
}
// Issue 2355: the version of the stored values (as attribute-values-version.ts: a hash of the set).
const attrVersion = () =>
  createHash("sha256").update(JSON.stringify(attrValues)).digest("hex").slice(0, 16);
// --- end specifications ---
let gaps = { no_price: false, no_category: false, stock_not_counted: false };
/** `/fake/slow {ms}`: each product write answers this much later. */
let slowMs = 0;

// --- Add a new product (issue 2318) ---
const SHOP_CHANNEL = "sc_01JG3Z8Q4W5E6R7T8Y9W0V1S01";
/** Products made through POST /admin/products, by id. */
let made = new Map();
const madeId = (kind, n) => `${kind}_01JG3Z8Q4W5E6R7T8Y9W0V1N${String(n).padStart(2, "0")}`;
/** What the overview says of a made product, as the real one would. */
function madeRow(p) {
  return {
    id: p.id,
    title: p.title,
    handle: p.handle,
    skus: p.variants.map((v) => v.sku),
    no_price: !p.variants[0].prices.length && !p.call_for_price,
    no_category: p.categories.length === 0,
    stock_not_counted: !p.variants[0].manage_inventory,
    needs_photo: !p.thumbnail,
  };
}
/** Answers for made products and the SKU search; undefined lets the request go on. */
function newProductRoute(req, url, body) {
  if (req.method === "GET" && url.pathname === "/admin/shop-channel") {
    return [200, { sales_channel_id: SHOP_CHANNEL }];
  }
  // The SKU check names no tab; "Already in the shop?" (issue 2368) and the list do.
  if (
    req.method === "GET" &&
    url.pathname === "/admin/products-overview" &&
    !url.searchParams.has("tab")
  ) {
    const q = (url.searchParams.get("q") ?? "").toLowerCase();
    const hit = (texts) => q && texts.some((t) => t.toLowerCase().includes(q));
    const rows = [...made.values()].map(madeRow).filter((r) => hit([r.handle, ...r.skus]));
    // The fixed product by its SKU; by its address the answer below stays.
    const skus = product.variants.map((v) => v.sku);
    if (hit(skus)) rows.unshift({ id: PRODUCT_ID, handle: product.handle, skus, ...gaps });
    if (rows.length) return [200, { products: rows, count: rows.length }];
    return undefined;
  }
  if (req.method === "POST" && url.pathname === "/admin/products") {
    const sku = body.variants?.[0]?.sku;
    const skus = [product.variants[0].sku, ...[...made.values()].map((p) => p.variants[0].sku)];
    if (skus.includes(sku)) {
      return [
        400,
        { type: "invalid_data", message: `Product variant with sku: ${sku}, already exists.` },
      ];
    }
    const n = made.size + 1;
    const created = {
      id: madeId("prod", n),
      title: body.title,
      handle: body.title.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
      status: body.status,
      description: body.description ?? null,
      thumbnail: null,
      images: [],
      metadata: {},
      updated_at: "2026-12-31T10:00:00.000Z",
      variants: [{ ...body.variants[0], id: madeId("variant", n) }],
      categories: body.categories.map(({ id }) => ({
        id,
        name: CATEGORIES.find((c) => c.id === id)?.name ?? id,
      })),
      brand: BRANDS.find((b) => b.id === body.additional_data?.brand_id) ?? null,
      call_for_price: false,
    };
    made.set(created.id, created);
    return [200, { product: { id: created.id, variants: [{ id: created.variants[0].id }] } }];
  }
  const pricing = url.pathname.match(/^\/admin\/variants\/([\w]+)\/pricing$/);
  const owner = pricing && [...made.values()].find((p) => p.variants[0].id === pricing[1]);
  if (owner && req.method === "POST") {
    owner.call_for_price = body.call_for_price;
    return [200, { pricing: { variant_id: pricing[1], call_for_price: body.call_for_price } }];
  }
  const one = made.get(url.pathname.match(/^\/admin\/products\/([\w]+)$/)?.[1]);
  if (one) {
    if (req.method === "POST") {
      if ("status" in body) one.status = body.status;
      one.updated_at = new Date(Date.parse(one.updated_at) + 60_000).toISOString();
    }
    const fields = url.searchParams.get("fields");
    const top = fields ? new Set(fields.split(",").map((f) => f.split(".")[0])) : null;
    const shown = Object.entries(one).filter(([k]) => k !== "call_for_price");
    const answer = Object.fromEntries(top ? shown.filter(([k]) => top.has(k)) : shown);
    return [200, { product: answer }];
  }
  return undefined;
}
// --- end: Add a new product ---

function freshProduct() {
  return {
    id: PRODUCT_ID,
    title: "Dome Camera 4MP",
    handle: "dome-camera-4mp",
    status: "draft",
    description: "A 4 MP dome camera for indoor use.",
    // The importer's smaller copy for the shop's cards (#2315 review): not one of the images.
    thumbnail: photo("photo-400"),
    images: [
      { id: "img_01", url: photo("photo"), rank: 0 },
      { id: "img_02", url: photo("photo-back"), rank: 1 },
    ],
    metadata: {
      needs_photo: false,
      model_number: "DC-4MP",
      warranty: 12,
      features: ["Night vision"],
    },
    updated_at: "2026-12-30T10:00:00.000Z",
    variants: [
      {
        id: VARIANT_ID,
        title: "Default",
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

// --- One-step price saves (issue 2355) ---------------------------------------------------------
// POST /admin/variants/:id/shop-price as set-variant-shop-price.ts: {amount, remove_region?,
// call_for_price?: false, card_amount?: int > 0 | null}, nothing else. Refused while call for
// price is on unless the save switches it off; a save that changes what customers pay must leave
// the card price within 1–1.5 × it, or bring one that fits (or null). All or nothing.
function setShopPrice(v, body) {
  const bad = (message) => [400, { type: "invalid_data", message }];
  const known = ["amount", "remove_region", "call_for_price", "card_amount", "expected"];
  if (Object.keys(body).some((k) => !known.includes(k))) return bad("Unrecognized fields");
  // `expected`: the prices the screen showed; changed meanwhile → 409, nothing saved (#2377).
  if (body.expected) {
    const now = {
      shop_amount: v.cfp ? null : v.shop,
      region_amount: v.cfp ? null : v.region,
      card_amount: v.cfp ? null : v.card,
      call_for_price: !!v.cfp,
    };
    if (Object.keys(now).some((k) => (body.expected[k] ?? null) !== now[k])) {
      return [409, { type: "conflict", code: "price_changed", message: "changed meanwhile" }];
    }
  }
  const { amount, card_amount: sent } = body;
  if (!Number.isInteger(amount) || amount <= 0 || amount > MAX_SHOP_PRICE) {
    return bad("The price must be a whole number of taka above 0.");
  }
  if (body.remove_region !== undefined && typeof body.remove_region !== "boolean") {
    return bad("remove_region: a boolean");
  }
  if (body.call_for_price !== undefined && body.call_for_price !== false) {
    return bad("call_for_price: only false");
  }
  if (sent !== undefined && sent !== null && !(Number.isInteger(sent) && sent > 0)) {
    return bad("card_amount: a whole number above 0 or null");
  }
  if (v.cfp && body.call_for_price !== false) {
    return [400, { type: "not_allowed", message: "Call for price is on for this variant." }];
  }
  // What customers pay now, as the server reads the prices (call for price aside).
  const before = v.region ?? v.shop;
  const after = (body.remove_region ? null : v.region) ?? amount;
  const fits = (card) => card >= after && card <= after * 1.5;
  if (
    sent === undefined
      ? v.card !== null && after !== before && !fits(v.card)
      : sent !== null && !fits(sent)
  ) {
    return bad("This price leaves the card price outside 1 to 1.5 × the cash price.");
  }
  v.cfp = false;
  if (sent !== undefined) v.card = sent;
  v.shop = amount;
  if (body.remove_region) v.region = null;
  return null;
}
// --- end One-step price saves ----------------------------------------------------------------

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
  card: null,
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
        pv("variant_01JG3Z8Q4W5E6R7T8Y9W0VP201", "2 MP", "PR-BUL-2", 3000, {
          cost: 2000,
          card: 4000,
        }),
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
    card_amount: v.cfp ? null : v.card,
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
function priceTableRoute(req, url, body) {
  if (!pricesOn) return null;
  const has = (k) => me.permissions.includes(k);
  if (req.method === "GET" && url.pathname === "/admin/products-overview") {
    const q = (url.searchParams.get("q") ?? "").toLowerCase();
    const brand = url.searchParams.get("brand");
    const noPrice = (url.searchParams.get("also") ?? "").split(",").includes("no_price");
    const variants = url.searchParams.get("variants") === "true";
    if (variants && !has("prices.view"))
      return [403, { message: "Your role does not allow this." }];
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
        products: hit.slice(offset, offset + limit).map((p) => ({
          id: p.id,
          title: p.title,
          thumbnail: null,
          brand_id: p.brand_id,
          // `variants=true` (issue 2329): each variant and what customers pay.
          ...(variants
            ? {
                variants: p.variants.map((v) => ({
                  id: v.id,
                  title: v.title,
                  sku: v.sku,
                  paid: v.cfp ? null : (v.region ?? v.shop),
                  call_for_price: v.cfp,
                })),
              }
            : {}),
        })),
        count: hit.length,
        counts: { all: priceCatalogue.length },
        stock: false,
        prices: has("prices.view"),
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
      v.card = null;
    }
    return [200, pricingOf(v)];
  }
  if (m[2] === "shop-price" && req.method === "POST") {
    if (!has("prices.edit") || !has("catalogue.edit")) return [403, { message: "no" }];
    const refusal = setShopPrice(v, body);
    return refusal ?? [200, pricingOf(v)];
  }
  return null;
}
// --- end Catalogue → Prices ------------------------------------------------------------------

// The products list (issue 382): a small catalogue the overview filters as the real one does.
// Brands and categories are the product screen's (BRANDS, CATEGORIES above).
const [ACME, BOLT] = BRANDS;
const [SECURITY, CAMERAS, DOME, NETWORKING] = CATEGORIES.map((c) => c.id);
const at = (location_id, name, units, sells = true) => ({ location_id, name, units, sells });
const products = [
  {
    id: "prod_01JG3Z8Q4W5E6R7T8Y9W0V1A2B",
    title: "Acme Dome 4MP",
    handle: "acme-dome-4mp",
    status: "published",
    thumbnail: null,
    skus: ["TN-CAM-0001"],
    brand_id: ACME.id,
    category_paths: [`${SECURITY}.${CAMERAS}.${DOME}`],
    content_status: "unique",
    missing_seo: false,
    no_price: false,
    stock_not_counted: false,
    price: 118500,
    price_varies: false,
    call_for_price: false,
    stock_state: "in",
    // Selling locations only (the real overview): Agargaon 8 + WH 31; Repair does not sell.
    stock_total: 39,
    stock_by_location: [
      at("sloc_a", "Agargaon", 8),
      at("sloc_w", "WH", 31),
      at("sloc_r", "Repair", 3, false),
    ],
  },
  {
    id: "prod_01JG3Z8Q4W5E6R7T8Y9W0V1A2C",
    title: "Acme Bullet range",
    handle: "acme-bullet",
    status: "published",
    thumbnail: null,
    skus: ["TN-CAM-0002", "TN-CAM-0003"],
    brand_id: ACME.id,
    category_paths: [`${SECURITY}.${CAMERAS}`],
    content_status: "distributor_copy",
    needs_check: true,
    possible_duplicates: true,
    missing_seo: true,
    no_price: false,
    stock_not_counted: false,
    price: 32900,
    price_varies: true,
    call_for_price: false,
    stock_state: "low",
    stock_total: 2,
    stock_by_location: [at("sloc_w", "WH", 2)],
  },
  {
    id: "prod_01JG3Z8Q4W5E6R7T8Y9W0V1A2D",
    title: "Zenit Recorder 16",
    handle: "zenit-recorder-16",
    status: "draft",
    thumbnail: null,
    skus: ["TN-NVR-0016"],
    brand_id: BOLT.id,
    category_paths: [NETWORKING],
    content_status: "missing",
    missing_seo: true,
    no_price: true,
    stock_not_counted: true,
    price: null,
    price_varies: false,
    call_for_price: true,
    stock_state: "in",
    stock_total: null,
    stock_by_location: null,
  },
  {
    id: "prod_01JG3Z8Q4W5E6R7T8Y9W0V1A2E",
    title: "Zenit Cable",
    handle: "zenit-cable",
    noindex: true,
    possible_duplicates: true,
    status: "published",
    thumbnail: null,
    skus: ["TN-CBL-0001"],
    brand_id: BOLT.id,
    category_paths: [],
    content_status: "unique",
    missing_seo: false,
    no_price: true,
    stock_not_counted: false,
    price: null,
    price_varies: false,
    call_for_price: false,
    stock_state: "out",
    stock_total: 0,
    stock_by_location: [at("sloc_w", "WH", 0)],
  },
  // Enough more for a second page.
  ...Array.from({ length: 56 }, (_, i) => {
    const n = String(i + 1).padStart(2, "0");
    return {
      id: `prod_01JG3Z8Q4W5E6R7T8Y9W0VX0${n}`,
      title: `Patch cord ${n}`,
      handle: `patch-cord-${n}`,
      status: "published",
      thumbnail: null,
      skus: [`TN-PC-00${n}`],
      brand_id: null,
      category_paths: [],
      content_status: "unique",
      missing_seo: false,
      no_price: false,
      stock_not_counted: false,
      price: 150,
      price_varies: false,
      call_for_price: false,
      stock_state: "in",
      stock_total: 100,
      stock_by_location: [at("sloc_w", "WH", 100)],
    };
  }),
];
const TABS = [
  "all",
  "published",
  "draft",
  "in_stock",
  "low_stock",
  "out_of_stock",
  "stock_not_counted",
  "no_price",
  "missing_seo",
  "unique_content",
  // "Needs work" chips (issue 2367).
  "no_category",
  "needs_photo",
  "missing_content",
  "needs_check",
  "possible_duplicates",
  "noindex",
  "distributor_copy",
];
// Only for roles with stock.view, as in the real route. "In stock" also lists products whose
// stock is not counted, as the shop does (issue 2353, lead decision).
const STOCK_TABS = ["in_stock", "low_stock", "out_of_stock"];
const inTab = (p, tab) =>
  tab === "all" ||
  (tab === "published" || tab === "draft" ? p.status === tab : false) ||
  (tab === "in_stock" && p.stock_state === "in") ||
  (tab === "low_stock" && p.stock_state === "low") ||
  (tab === "out_of_stock" && p.stock_state === "out") ||
  (tab === "unique_content" && p.content_status === "unique") ||
  (["stock_not_counted", "no_price", "missing_seo"].includes(tab) && p[tab] === true) ||
  // As lib/products-overview.ts: derived from the row, or flagged on it.
  (tab === "no_category" && p.category_paths.length === 0) ||
  (tab === "needs_photo" && !p.thumbnail) ||
  (tab === "missing_content" && p.content_status === "missing") ||
  (tab === "distributor_copy" && p.content_status === "distributor_copy") ||
  (["needs_check", "possible_duplicates", "noindex"].includes(tab) && p[tab] === true);

function overview(params) {
  const stock = me.permissions.includes("stock.view");
  const prices = me.permissions.includes("prices.view");
  const tab = params.get("tab") ?? "all";
  const also = (params.get("also") ?? "").split(",").filter(Boolean);
  if (!stock && [tab, ...also].some((t) => STOCK_TABS.includes(t))) {
    return [403, { message: "Your role does not allow this." }];
  }
  const q = (params.get("q") ?? "").trim().toLowerCase();
  const brand = params.get("brand");
  const category = params.get("category");
  const subcats = params.get("subcats") !== "no";
  const narrowed = products.filter(
    (p) =>
      (!q || [p.title, p.handle, ...p.skus].some((s) => s.toLowerCase().includes(q))) &&
      also.every((f) => inTab(p, f)) &&
      (!brand || p.brand_id === brand) &&
      (!category ||
        p.category_paths.some((path) => {
          const ids = path.split(".");
          return subcats ? ids.includes(category) : ids.at(-1) === category;
        })),
  );
  const matching = narrowed.filter((p) => inTab(p, tab));
  const limit = Number(params.get("limit") ?? 50);
  const offset = Number(params.get("offset") ?? 0);
  const strip = (p) => {
    const row = { ...p };
    if (!prices) for (const f of ["price", "price_varies", "call_for_price"]) delete row[f];
    if (!stock) for (const f of ["stock_state", "stock_total", "stock_by_location"]) delete row[f];
    return row;
  };
  const tabs = TABS.filter((t) => stock || !STOCK_TABS.includes(t));
  return [
    200,
    {
      products: matching.slice(offset, offset + limit).map(strip),
      count: matching.length,
      offset,
      limit,
      counts: Object.fromEntries(tabs.map((t) => [t, narrowed.filter((p) => inTab(p, t)).length])),
      stock,
      prices,
    },
  ];
}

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
    brand = DEFAULT_BRAND;
    product = freshProduct();
    stock = freshStock();
    attrValues = freshValues();
    doorProduct = false;
    uploads = 0;
    gaps = { no_price: false, no_category: false, stock_not_counted: false };
    slowMs = 0;
    made = new Map(); // Add a new product (issue 2318)
    resetChecks(); // Data check banner (issue 2365)
    resetPrices();
    pricesOn = false;
    priceCatalogue = freshPriceCatalogue();
    resetPromotions(); // Promotions (issue 2391)
    return send(res, 204);
  }
  if (req.method === "GET" && url.pathname === "/fake/headers") {
    return send(res, 200, seenHeaders.get(url.searchParams.get("path")) ?? null);
  }

  if (req.method === "GET" && url.pathname === "/fake/body") {
    return send(res, 200, bodies.get(url.searchParams.get("path")) ?? null);
  }
  if (req.method === "GET" && /^\/fake\/[\w-]+\.png$/.test(url.pathname)) {
    res.writeHead(200, { "content-type": "image/png" });
    return res.end(PNG);
  }
  if (req.method === "GET" && url.pathname === "/fake/state") return send(res, 200, product);
  if (req.method === "GET" && url.pathname === "/fake/promotions") {
    return send(res, 200, promotionsState());
  }
  if (req.method === "GET" && url.pathname === "/fake/made")
    return send(res, 200, [...made.values()]);
  // A product without any photo, flagged "No real photo yet" (#297).
  if (req.method === "POST" && url.pathname === "/fake/product/no-photos") {
    Object.assign(product, { images: [], thumbnail: null, metadata: { needs_photo: true } });
    return send(res, 204);
  }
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
  if (req.method === "POST" && url.pathname === "/fake/promotions") {
    setPromotionsFake(JSON.parse(raw || "{}"));
    return send(res, 204);
  }
  // Catalogue → Prices (issue 2319): its own catalogue, and a look at a variant's prices.
  if (req.method === "POST" && url.pathname === "/fake/prices") {
    pricesOn = true;
    return send(res, 204);
  }
  // Someone else changes a variant's shop price meanwhile: `{id, shop}`.
  if (req.method === "POST" && url.pathname === "/fake/prices/touch") {
    const { id: vid, shop } = JSON.parse(raw);
    const v = allVariants().find((x) => x.id === vid);
    if (v) v.shop = shop;
    return send(res, 204);
  }
  if (req.method === "GET" && url.pathname === "/fake/prices/variant") {
    return send(res, 200, allVariants().find((v) => v.id === url.searchParams.get("id")) ?? null);
  }
  if (req.method === "POST" && url.pathname === "/fake/door-product") {
    doorProduct = true;
    attrValues.attr_door = { value_text: "lock" };
    return send(res, 204);
  }
  // Someone else changes one attribute value meanwhile: `{id, value}` (typed columns).
  if (req.method === "POST" && url.pathname === "/fake/attribute") {
    const { id: attrId, value } = JSON.parse(raw);
    attrValues[attrId] = value;
    return send(res, 204);
  }
  if (req.method === "POST" && url.pathname === "/fake/brand") {
    brand = { ...DEFAULT_BRAND, ...JSON.parse(raw) };
    return send(res, 204);
  }
  if (req.method === "POST" && url.pathname === "/fake/slow") {
    slowMs = JSON.parse(raw).ms;
    return send(res, 204);
  }
  // The product's stock: `manage_inventory` and `allow_backorder`, `kit`, `missed` (no row), `own`
  // locations, `levels` (replaced whole), `slowMs` per count saved. `items: "unlinked"`: counted
  // before and switched off; `items: "never"`: no stock item was ever made.
  if (req.method === "POST" && url.pathname === "/fake/stock") {
    const { items, title, manage_inventory, allow_backorder, ...next } = JSON.parse(raw);
    const variant = product.variants[0];
    if (title) product.title = title; // someone else renames the product
    if (manage_inventory !== undefined) variant.manage_inventory = manage_inventory;
    if (allow_backorder !== undefined) variant.allow_backorder = allow_backorder;
    stock = { ...stock, ...next };
    // A bundle: two units of the one item make one sold.
    if ("kit" in next) variant.inventory_items[0].required_quantity = next.kit ? 2 : 1;
    if (items) {
      stock.unlinked = items === "unlinked" ? variant.inventory_items : [];
      if (items === "never") stock.levels = {};
      variant.inventory_items = [];
    }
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

  // No sign-in needed, as in lib/rbac/guard.ts PUBLIC_ADMIN_PATHS.
  if (req.method === "GET" && url.pathname === "/admin/login-brand") return send(res, 200, brand);
  const bearer = (req.headers.authorization ?? "").startsWith("Bearer ");
  if (url.pathname.startsWith("/admin/") && !bearer) {
    return send(res, 401, { message: "unauthorized" });
  }
  if (req.method === "POST" && url.pathname === "/admin/uploads") {
    if (!(req.headers["content-type"] ?? "").startsWith("multipart/form-data")) {
      return send(res, 415, { message: "Send the request body as JSON." });
    }
    uploads += 1;
    return send(res, 200, { files: [{ id: `file_${uploads}`, url: photo(`upload-${uploads}`) }] });
  }
  if (req.method === "POST") bodies.set(url.pathname, body);
  const promoted = promotionsRoute(req, url, body, { me, catalogue: products });
  if (promoted) return send(res, promoted[0], promoted[1]);
  const priced = priceTableRoute(req, url, body);
  if (priced) return send(res, priced[0], priced[1]);
  const madeAnswer = newProductRoute(req, url, body); // Add a new product (issue 2318)
  if (madeAnswer) return send(res, ...madeAnswer);
  if (pricesRoute(req, url, body, res)) return;
  if (await seoRoute(req, url, body, res)) return;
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
      // Hide from Google (issue 2363): Medusa merges metadata keys.
      if (body.metadata) product.metadata = { ...product.metadata, ...body.metadata };
      if (Array.isArray(body.categories)) {
        product.categories = body.categories.map(({ id }) => {
          const c = CATEGORIES.find((x) => x.id === id);
          return { id, name: c?.name ?? id };
        });
      }
      if (Array.isArray(body.images)) {
        product.images = body.images.map((img, rank) => ({
          id: img.id ?? `img_new_${rank}_${Date.now()}`,
          url: img.url,
          rank,
        }));
      }
      if ("thumbnail" in body) product.thumbnail = body.thumbnail;
      if (body.additional_data && "brand_id" in body.additional_data) {
        const id = body.additional_data.brand_id;
        product.brand = id ? { ...BRANDS.find((b) => b.id === id) } : null;
      }
      touch();
    }
    return send(res, 200, { product: pick(url.searchParams.get("fields")) });
  }
  if (req.method === "GET" && url.pathname === "/admin/media") {
    const q = (url.searchParams.get("q") ?? "").toLowerCase();
    const found = MEDIA.filter((m) => m.filename.includes(q));
    return send(res, 200, { items: found, count: found.length });
  }
  if (req.method === "POST" && url.pathname === "/admin/media/attach") {
    // As lib/media.ts: after the product's photos, skipping ones it already shows.
    const have = new Set(product.images.map((i) => i.url));
    const added = MEDIA.filter((m) => body.media_ids.includes(m.id) && !have.has(m.url));
    for (const m of added) {
      product.images.push({ id: `img_lib_${m.id}`, url: m.url, rank: product.images.length });
    }
    if (!product.thumbnail && product.images.length) product.thumbnail = product.images[0].url;
    if (added.length) touch();
    return send(res, 200, { product_id: PRODUCT_ID, added: added.map((m) => m.id) });
  }
  if (req.method === "GET" && url.pathname === "/admin/products-overview") {
    // The products list (issue 382) always names a tab; the product screen's check does not.
    if (url.searchParams.has("tab")) {
      const [status, answer] = overview(url.searchParams);
      return send(res, status, answer);
    }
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
  if (stock.slowMs && req.method === "POST" && url.pathname.startsWith("/admin/inventory-items/")) {
    await new Promise((r) => setTimeout(r, stock.slowMs));
  }
  const stockAnswer = stockRoutes(req.method, url, body);
  if (stockAnswer) return send(res, stockAnswer[0], stockAnswer[1]);
  // Specifications (issue 2316).
  if (url.pathname === `/admin/products/${PRODUCT_ID}/attributes`) {
    if (req.method === "POST") {
      if (slowMs) await new Promise((r) => setTimeout(r, slowMs));
      // Issue 2355: values changed since the version the editor read.
      if (body.expected_version !== undefined && body.expected_version !== attrVersion()) {
        return send(res, 409, {
          type: "conflict",
          code: "attributes_changed",
          message: "The specifications were changed meanwhile.",
          version: attrVersion(),
        });
      }
      const refused = setAttributes(body.values ?? []);
      if (refused) return send(res, 400, { type: "invalid_data", message: refused });
    }
    return send(res, 200, attributesAnswer());
  }
  if (req.method === "POST" && url.pathname === `/admin/products/${PRODUCT_ID}/details`) {
    const needsEdit = "warranty" in body || "featured" in body;
    if (needsEdit && !me.permissions.includes("catalogue.edit")) {
      return send(res, 403, { message: "forbidden" });
    }
    product.metadata = { ...product.metadata, ...body };
    touch();
    return send(res, 200, { details: body });
  }
  // The Bangla version card (issue 2371): the content route with the route table's rights.
  if (req.method === "POST" && url.pathname === `/admin/products/${PRODUCT_ID}/content`) {
    return send(res, ...contentRoute(body));
  }
  if (checksRoute(req, url, body, res)) return; // Data check banner (issue 2365)
  // The activity card (issue 2364): the audit log, filtered to one record.
  if (req.method === "GET" && url.pathname === "/admin/audit") {
    if (!can("audit.view")) return send(res, 403, { type: "not_allowed", message: "Not allowed" });
    const entries = url.searchParams.get("entity_id") === PRODUCT_ID ? AUDIT : [];
    return send(res, 200, { entries, count: entries.length, limit: 20, offset: 0 });
  }
  const other = url.pathname.match(/^\/admin\/products\/([\w-]+)$/);
  // A product id the fake does not hold, as Medusa: not found.
  if (other && other[1].endsWith("404")) return send(res, 404, { message: "not found" });
  if (other && req.method === "GET") {
    // The products list's catalogue has titles (the Promotions product picker, issue 2391).
    const listed =
      url.searchParams.get("fields")?.includes("title") && products.find((p) => p.id === other[1]);
    return send(res, 200, { product: { id: other[1], ...(listed && { title: listed.title }) } });
  }
  if (other && req.method === "POST") {
    return send(res, 200, { product: { id: other[1], title: body.title } });
  }

  send(res, 404, { message: "not found" });
});

/** The stock routes as the API answers them (backend lib/stock-by-location.ts, stock-edit-check.ts). */
function stockRoutes(method, url, body) {
  const variant = product.variants[0];
  if (method === "GET" && url.pathname === "/admin/stock-by-location") {
    if (!can("stock.view")) return [403, { message: "forbidden" }];
    const asked = url.searchParams.get("product_id");
    if (!asked) return [400, { message: "the card asks for one product" }];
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
    const status = best >= 4 ? "in" : best > 0 ? "low" : "out";
    const rows =
      variant.manage_inventory && !stock.missed && asked === product.id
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
              status,
            },
          ]
        : [];
    return [
      200,
      {
        locations: LOCATIONS.map((l) => ({
          ...l,
          skus_in_stock: 0,
          editable: can("stock.edit") && stock.own.includes(l.id),
        })),
        rows,
        count: rows.length,
        offset: 0,
        limit: 100,
        product_status: variant.manage_inventory ? status : "in",
      },
    ];
  }
  const level = url.pathname.match(
    /^\/admin\/inventory-items\/(iitem_\w+)\/location-levels(?:\/(sloc_\w+))?$/,
  );
  if (method === "POST" && level) {
    const location = level[2] ?? body.location_id;
    if (!can("stock.edit") || !stock.own.includes(location)) {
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
    // Medusa refuses a second number for one location.
    if (stock.levels[location]) return [400, { message: "Inventory level already exists." }];
    stock.levels = { ...stock.levels, [location]: { stocked: q, reserved: 0 } };
    log.push(`audit inventory-items.location-levels ${location} ${q}`);
    return [200, { inventory_item: { id: ITEM_ID } }];
  }
  const variantPath = `/admin/products/${product.id}/variants/${variant.id}`;
  if (method === "POST" && url.pathname === variantPath) {
    if (!can("catalogue.edit") || !can("stock.edit")) return [403, { message: "forbidden" }];
    if ("manage_inventory" in body) variant.manage_inventory = body.manage_inventory;
    // The items it was counted with come back with their numbers (backend lib/count-again.ts);
    // else Medusa makes a new one, at no location.
    if (body.manage_inventory === true && !variant.inventory_items.length) {
      const before = stock.unlinked;
      if (!before.length) stock.levels = {};
      variant.inventory_items = before.length
        ? before
        : [{ inventory_item_id: ITEM_ID, required_quantity: 1 }];
      stock.unlinked = [];
    }
    return [200, { product }];
  }
  return null;
}

// --- Prices of the product screen (issue 2314) ---
// GET/POST /admin/variants/:id/pricing, POST …/shop-price and …/cost, with the server's rights:
// cost, margin and the minimum margin only for `cost.view` (route + response filter).
// `/fake/pricing {variant?, ...}` sets a variant's prices (someone else changes them meanwhile);
// `/fake/variants {two: true}` gives the product a second variant.
const VARIANT_2 = "variant_01JG3Z8Q4W5E6R7T8Y9W0V1V02";
const MAX_SHOP_PRICE = 100_000_000;
let prices = new Map();

function freshPrices() {
  return {
    shop: 18500,
    region: null,
    card: 19425,
    cfp: false,
    cost: 16000,
    updated: "2026-12-30T10:00:00.000Z",
  };
}

function resetPrices() {
  prices = new Map([
    [VARIANT_ID, freshPrices()],
    [VARIANT_2, { ...freshPrices(), shop: 24000, card: null, cost: null }],
  ]);
}
resetPrices();

const can = (key) => (me.permissions ?? []).includes(key);
const refused = (res, required) =>
  send(res, 403, { type: "not_allowed", message: "Not allowed", required });

function pricingView(id) {
  const v = prices.get(id);
  const paid = v.region ?? v.shop;
  const out = {
    variant_id: id,
    amount: paid,
    shop_amount: v.shop,
    region_amount: v.region,
    card_amount: v.card,
    call_for_price: v.cfp,
    price_updated_at: v.updated,
  };
  if (can("cost.view")) {
    out.cost_amount = v.cost;
    out.margin_pct =
      v.cost !== null && paid ? Math.round(((paid - v.cost) / paid) * 1000) / 10 : null;
    out.min_margin_pct = 10;
  }
  return { pricing: out };
}

function pricesRoute(req, url, body, res) {
  if (req.method === "POST" && url.pathname === "/fake/pricing") {
    const id = body.variant ?? VARIANT_ID;
    const rest = { ...body };
    delete rest.variant;
    prices.set(id, { ...prices.get(id), ...rest, updated: new Date().toISOString() });
    send(res, 204);
    return true;
  }
  if (req.method === "GET" && url.pathname === "/fake/pricing") {
    send(res, 200, prices.get(url.searchParams.get("variant") ?? VARIANT_ID) ?? null);
    return true;
  }
  if (req.method === "POST" && url.pathname === "/fake/variants") {
    product.variants = body.two
      ? [
          { id: VARIANT_ID, title: "4 mm lens", sku: "DC-4MP-01" },
          { id: VARIANT_2, title: "2.8 mm lens", sku: "DC-4MP-02" },
        ]
      : freshProduct().variants;
    send(res, 204);
    return true;
  }
  const m = url.pathname.match(/^\/admin\/variants\/([\w-]+)\/(pricing|shop-price|cost)$/);
  if (!m) return false;
  const [, id, what] = m;
  const v = prices.get(id);
  if (!v) {
    send(res, 404, { message: "Variant not found" });
    return true;
  }
  if (what === "pricing" && req.method === "GET") {
    if (!can("prices.view")) refused(res, ["prices.view"]);
    else send(res, 200, pricingView(id));
    return true;
  }
  if (what === "pricing" && req.method === "POST") {
    if (!can("prices.edit")) return (refused(res, ["prices.edit"]), true);
    const { card_amount: card, call_for_price: cfp } = body;
    if (cfp) {
      v.shop = null;
      v.region = null;
    }
    const cash = cfp ? null : (v.region ?? v.shop);
    if (card !== null && (cash === null || card < cash || card > cash * 1.5)) {
      send(res, 400, { type: "invalid_data", message: "card price" });
      return true;
    }
    Object.assign(v, { card, cfp, updated: new Date().toISOString() });
    send(res, 200, pricingView(id));
    return true;
  }
  if (what === "shop-price" && req.method === "POST") {
    if (!can("prices.edit") || !can("catalogue.edit")) {
      return (refused(res, ["catalogue.edit", "prices.edit"]), true);
    }
    const refusal = setShopPrice(v, body);
    if (refusal) send(res, ...refusal);
    else {
      v.updated = new Date().toISOString();
      send(res, 200, pricingView(id));
    }
    return true;
  }
  if (what === "cost" && req.method === "POST") {
    if (!can("cost.edit")) return (refused(res, ["cost.edit"]), true);
    v.cost = body.cost_amount;
    send(res, 200, { variant_id: id, cost_amount: v.cost });
    return true;
  }
  return false;
}

// --- Search appearance of the product screen (issue 2362) ---
// POST /admin/products/:id/seo with the route table's rights; `/fake/seo {...}` sets metadata keys
// (someone else's save, or a product that already has them).
async function seoRoute(req, url, body, res) {
  if (req.method === "POST" && url.pathname === "/fake/seo") {
    product.metadata = { ...product.metadata, ...body };
    touch();
    send(res, 204);
    return true;
  }
  // Advanced SEO (issue 2363): the canonical check and the rule for Hide from Google.
  if (req.method === "GET" && url.pathname === "/admin/seo/canonical-check") {
    const path = url.searchParams.get("path") ?? "";
    // Product and category pages of the shop (a category's handle: its name in small letters).
    const known = new Set([
      ...products.map((p) => `/${p.handle}`),
      ...CATEGORIES.map((c) => `/${c.name.toLowerCase()}`),
    ]);
    const problem =
      path === "/hidden-page"
        ? "noindex"
        : path === "/old-page"
          ? "redirected"
          : known.has(path)
            ? null
            : "missing";
    send(res, 200, { problem });
    return true;
  }
  if (
    req.method === "POST" &&
    url.pathname === `/admin/products/${PRODUCT_ID}` &&
    body.metadata &&
    "seo_noindex" in body.metadata &&
    !(can("catalogue.edit") || (can("catalogue.edit_content") && can("content.publish")))
  ) {
    refused(res, ["catalogue.edit"]);
    return true;
  }
  if (req.method !== "POST" || url.pathname !== `/admin/products/${PRODUCT_ID}/seo`) return false;
  if (!can("catalogue.edit") && !can("catalogue.edit_content")) {
    refused(res, ["catalogue.edit_content"]);
    return true;
  }
  const og = body.og_image;
  if (typeof og === "string" && og && !/^(https:\/\/|\/(?![/\\]))\S+$/.test(og)) {
    send(res, 400, { type: "invalid_data", message: "og_image" });
    return true;
  }
  if (typeof body.canonical_url === "string" && /^https?:/.test(body.canonical_url)) {
    // As sameSiteCanonical: a link to another site is refused, one of this shop saved as its path.
    const u = new URL(body.canonical_url);
    if (u.hostname !== "shop.example") {
      send(res, 400, { type: "invalid_data", message: "canonical_url" });
      return true;
    }
    body.canonical_url = u.pathname;
  }
  if (slowMs) await new Promise((r) => setTimeout(r, slowMs));
  // As the server: text is stored with its spaces tidied, and "" removes the key.
  const next = { ...product.metadata };
  for (const [key, value] of Object.entries(body)) {
    const v =
      typeof value === "string" && key.startsWith("seo_")
        ? value.replace(/\s+/g, " ").trim()
        : key === "gtin" && typeof value === "string"
          ? value.replace(/[\s-]/g, "")
          : value;
    if (v === "") delete next[key];
    else next[key] = v;
  }
  product.metadata = next;
  touch();
  send(res, 200, { seo: body });
  return true;
}

// --- Product content (issue 2371): POST /admin/products/:id/content ---
// Only the keys sent change; "" clears one. The warranty terms need `catalogue.edit`.
const CONTENT_MAX = { title_bn: 200, description_bn: 10000, summary_bn: 600 };
/** Approximately content-rules.ts `fitsChars`: code units, or graphemes within 4 units each (without its hasanta join). */
const fitsChars = (text, max) =>
  text.length <= max ||
  (text.length <= max * 4 && [...new Intl.Segmenter().segment(text)].length <= max);
function contentRoute(body) {
  const warranty = "warranty_text" in body || "warranty_text_bn" in body;
  const mayWrite = warranty
    ? can("catalogue.edit")
    : can("catalogue.edit") || can("catalogue.edit_content");
  if (!mayWrite) return [403, { type: "not_allowed", message: "Not allowed" }];
  const meta = { ...product.metadata };
  for (const [key, value] of Object.entries(body)) {
    if (typeof value !== "string") return [400, { type: "invalid_data", message: key }];
    const text = value.trim();
    if (key in CONTENT_MAX && !fitsChars(text, CONTENT_MAX[key])) {
      return [400, { type: "invalid_data", message: `${key}: too long` }];
    }
    if (text) meta[key] = text;
    else delete meta[key];
  }
  product.metadata = meta;
  touch();
  return [200, { content: body }];
}

// --- Data check banner (issue 2365): GET /admin/product-checks, POST …/check and …/resolve ---
// `/fake/check {check?, twins?}` sets the fixed product's check and its possible duplicates.
let productCheck = null;
let twins = [];
function resetChecks() {
  productCheck = null;
  twins = [];
}
const REASONS = ["product_unclear", "unit_unclear", "no_price", "duplicate", "other"];

function checksRoute(req, url, body, res) {
  if (req.method === "POST" && url.pathname === "/fake/check") {
    if ("check" in body) productCheck = body.check;
    if ("twins" in body) twins = body.twins;
    send(res, 204);
    return true;
  }
  // The fixed product's status, as if it had been published before.
  if (req.method === "POST" && url.pathname === "/fake/product/status") {
    product.status = body.status;
    send(res, 204);
    return true;
  }
  if (req.method === "GET" && url.pathname === "/admin/product-checks") {
    if (!can("catalogue.view")) return (refused(res, ["catalogue.view"]), true);
    const mine = url.searchParams.get("product_id") === PRODUCT_ID;
    send(res, 200, { check: mine ? productCheck : null, twins: mine ? twins : [] });
    return true;
  }
  const flag = url.pathname === `/admin/products/${PRODUCT_ID}/check`;
  const resolve = url.pathname === `/admin/products/${PRODUCT_ID}/check/resolve`;
  if (req.method !== "POST" || !(flag || resolve)) return false;
  // The route table: the draft needs catalogue.edit; the rest a content or catalogue right.
  const mayWrite =
    flag && body.draft === true
      ? can("catalogue.edit")
      : can("catalogue.edit") || can("catalogue.edit_content");
  if (!mayWrite) return (refused(res, ["catalogue.edit"]), true);
  if (resolve) {
    if (productCheck?.status !== "open")
      return (send(res, 404, { message: "No open check" }), true);
    productCheck = { ...productCheck, status: "checked", checked_at: new Date().toISOString() };
    send(res, 200, { check: productCheck });
    return true;
  }
  const reasons = Array.isArray(body.reasons) ? body.reasons : [];
  if (!reasons.length || !reasons.every((r) => REASONS.includes(r))) {
    send(res, 400, { type: "invalid_data", message: "Pick at least one reason." });
    return true;
  }
  if (typeof body.note === "string" && body.note.trim().length > 500) {
    send(res, 400, { type: "invalid_data", message: "The note is too long." });
    return true;
  }
  productCheck = {
    product_id: PRODUCT_ID,
    reasons,
    note: body.note ?? null,
    status: "open",
    flagged_by: "user_1",
    flagged_at: new Date().toISOString(),
    checked_by: null,
    checked_at: null,
  };
  if (body.draft === true) {
    product.status = "draft";
    touch();
  }
  send(res, 200, { check: productCheck });
  return true;
}
// --- Activity (issue 2364): the fixed product's audit entries, newest first ---
const audit = (n, action, actor, at, before, after) => ({
  id: `audit_01JG3Z8Q4W5E6R7T8Y9W0V1E0${n}`,
  actor_user_id: actor ? `user_${n}` : null,
  actor_email: actor?.email ?? null,
  actor_role: actor?.role ?? null,
  breakglass: false,
  action,
  entity_type: action.startsWith("products.") ? "products" : "product",
  entity_id: PRODUCT_ID,
  before,
  after,
  created_at: at,
});
const AUDIT = [
  audit(
    4,
    "product.check.flag",
    { email: "writer@example.com", role: "writer" },
    "2026-12-31T04:30:00.000Z",
    null,
    { reasons: ["unit_unclear"], note: "Is it one camera or a pair?" },
  ),
  audit(
    3,
    "product.content.update",
    { email: "writer@example.com", role: "writer" },
    "2026-12-30T12:15:00.000Z",
    { title_bn: null },
    { title_bn: "ডোম ক্যামেরা 4MP" },
  ),
  audit(
    2,
    "products.update",
    { email: "manager@example.com", role: "manager" },
    "2026-12-30T10:00:00.000Z",
    { title: "Dome Cam 4MP", metadata: { warranty: 6 } },
    { title: "Dome Camera 4MP", metadata: { warranty: 12 } },
  ),
  audit(1, "products.create", null, "2026-12-29T08:00:00.000Z", null, null),
];

server.listen(port, "127.0.0.1");
