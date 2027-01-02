import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { brandsRoute, resetBrands, touchBrand } from "./fake-brands.mjs";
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
/** `/fake/door-category` (issue 2400): the product is in one of the client's door categories. */
let doorCategory = false;

function attributesAnswer() {
  const mayEditDoor = me.permissions.includes("builder.edit");
  const attributes = doorProduct ? [...ATTRIBUTES, ...DOOR] : ATTRIBUTES;
  return {
    attributes,
    door_attributes: doorProduct || !mayEditDoor ? [] : DOOR,
    door_product: doorProduct || doorCategory,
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
/** `/fake/slow {ms}`: each product write answers this much later; `{listMs}` the list. */
let slowMs = 0;
let slowListMs = 0;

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
// Brands and categories added from a New product picker (issue 2360); /log/reset drops them.
const SEEDED = { brands: BRANDS.length, categories: CATEGORIES.length };

function newProductRoute(req, url, body) {
  if (req.method === "POST" && url.pathname === "/admin/brands") {
    if (!me.permissions.includes("catalogue.edit")) return [403, { message: "no" }];
    const brand = { id: madeId("brand", BRANDS.length + 1), name: body.name };
    BRANDS.push(brand);
    return [201, { brand }];
  }
  if (req.method === "POST" && url.pathname === "/admin/product-categories") {
    if (!me.permissions.includes("catalogue.edit")) return [403, { message: "no" }];
    const made = {
      id: madeId("pcat", CATEGORIES.length + 1),
      name: body.name,
      parent_category_id: null,
      is_active: false,
    };
    CATEGORIES.push(made);
    return [200, { product_category: made }];
  }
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
    const one = url.searchParams.get("id");
    const hit = (texts) => q && texts.some((t) => t.toLowerCase().includes(q));
    const rows = [...made.values()]
      .map(madeRow)
      .filter((r) => (one ? r.id === one : hit([r.handle, ...r.skus])));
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
    // Medusa 2.25 answers a taken address with 400 invalid_data (backend new-product.spec.ts).
    const handle = body.handle ?? body.title.toLowerCase().replace(/[^a-z0-9]+/g, "-");
    if ([product.handle, ...[...made.values()].map((p) => p.handle)].includes(handle)) {
      return [
        400,
        { type: "invalid_data", message: `Product with handle: ${handle}, already exists.` },
      ];
    }
    const n = made.size + 1;
    const created = {
      id: madeId("prod", n),
      title: body.title,
      handle,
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
// A new or lower price below cost plus the minimum margin: only the Owner, with a reason; without
// `cost.view` any new or lower price of a product with a cost (issue 2435, as price-margin-guard.ts).
function marginRefusal(v, lower, pct, reason) {
  if (!lower.length || v.cost === null) return null;
  const no = (code) => [409, { type: "not_allowed", code, message: code }];
  if (!can("cost.view")) return no("needs_cost_view");
  const below = lower.some((a) => a * (100 - pct) < v.cost * 100);
  return below && !(reason && me.role === "owner") ? no("below_margin") : null;
}
function setShopPrice(v, body, pct) {
  const bad = (message) => [400, { type: "invalid_data", message }];
  const known = [
    "amount",
    "remove_region",
    "call_for_price",
    "card_amount",
    "expected",
    "below_margin_reason",
  ];
  if (Object.keys(body).some((k) => !known.includes(k))) return bad("Unrecognized fields");
  if ("below_margin_reason" in body && me.role !== "owner")
    return [403, { message: "Not allowed" }];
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
  // A region price taken away by the save: everyone paid the lower of the two.
  const shop =
    body.remove_region && v.region !== null ? Math.min(v.region, v.shop ?? Infinity) : v.shop;
  const lower = shop === null || amount < shop || after < before ? [amount] : [];
  const margin = marginRefusal(v, lower, pct, body.below_margin_reason);
  if (margin) return margin;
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
    const one = url.searchParams.get("id");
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
        (!one || p.id === one) &&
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
    const refusal = setShopPrice(v, body, 20);
    return refusal ?? [200, pricingOf(v)];
  }
  return null;
}
// --- Prices & stock: the stock columns (issue 2319) ---------------------------------------------
// Each variant of the Prices catalogue has a stock item with a level per location, except the
// Recorder (a kit: read-only) and the Cable (not counted). Where staff may change stock is the
// Stock card's `stock.own`. `/fake/prices/stock {variant, location, stocked}` is someone else's
// count meanwhile; `/fake/prices/stock-lock {on}` holds the stock lock (409, number unchanged);
// `/fake/prices/stock-read {fail}` makes reading the stock fail (500).
const itemOf = (variantId) => variantId.replace("variant_", "iitem_");
function freshPriceStock() {
  const levels = new Map();
  for (const v of freshPriceCatalogue().flatMap((p) => p.variants)) {
    if (v.sku === "PR-CBL-1") continue;
    levels.set(v.id, {
      [LOCATIONS[0].id]: {
        stocked: v.sku === "PR-DOME-4" ? 12 : 4,
        reserved: v.sku === "PR-DOME-4" ? 2 : 0,
      },
      [LOCATIONS[1].id]: { stocked: 3, reserved: 0 },
    });
  }
  return { levels, lock: false, readFails: false };
}
let priceStock = freshPriceStock();
function priceStockRoute(req, url, body) {
  const has = (k) => me.permissions.includes(k);
  if (req.method === "GET" && url.pathname === "/admin/stock-by-location") {
    const ids = url.searchParams.get("product_ids");
    if (!ids) return null;
    if (!has("stock.view")) return [403, { message: "forbidden" }];
    if (priceStock.readFails) return [500, { message: "down" }];
    const wanted = new Set(ids.split(","));
    const rows = priceCatalogue
      .filter((p) => wanted.has(p.id))
      .flatMap((p) =>
        p.variants
          .filter((v) => priceStock.levels.has(v.id))
          .map((v) => ({
            variant_id: v.id,
            product_id: p.id,
            product_title: p.title,
            variant_title: p.variants.length > 1 ? v.title : null,
            sku: v.sku,
            inventory_item_id: v.sku === "PR-NVR-16" ? null : itemOf(v.id),
            levels: priceStock.levels.get(v.id),
            available: 0,
            status: "in",
          })),
      );
    const limit = Number(url.searchParams.get("limit") ?? 50);
    const offset = Number(url.searchParams.get("offset") ?? 0);
    return [
      200,
      {
        locations: LOCATIONS.map((l) => ({
          ...l,
          skus_in_stock: 0,
          editable: has("stock.edit") && stock.own.includes(l.id),
        })),
        rows: rows.slice(offset, offset + limit),
        count: rows.length,
        offset,
        limit,
      },
    ];
  }
  const m = url.pathname.match(
    /^\/admin\/inventory-items\/(iitem_\w+)\/location-levels\/(sloc_\w+)$/,
  );
  const variantId = m && m[1].replace("iitem_", "variant_");
  if (req.method !== "POST" || !m || !priceStock.levels.has(variantId)) return null;
  if (!has("stock.edit") || !stock.own.includes(m[2])) return [403, { message: "forbidden" }];
  const now = priceStock.levels.get(variantId)[m[2]];
  if (!now) return [404, { message: "no level" }];
  const q = body.stocked_quantity;
  if (!Number.isInteger(q) || q < 0 || q > 1_000_000) return [400, { message: "quantity" }];
  if (priceStock.lock) return [409, { message: "Someone else is changing this stock." }];
  if (body.expected_quantity !== now.stocked) {
    return [
      409,
      { message: `This stock changed while you were editing: it is now ${now.stocked}.` },
    ];
  }
  now.stocked = q;
  log.push(`audit stock.adjust ${m[2]} ${q}`);
  return [200, { inventory_item: { id: m[1] } }];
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
// The bulk bar (issue 2360) changes statuses; /log/reset puts them back.
const STATUSES = new Map(products.map((p) => [p.id, p.status]));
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

// --- Brand filter (issue 2339): more brands than one page. `POST /fake/brands {fillers: n}` puts
// n brands before the seeded ones (as a shop sorted by rank would), so those fall off page one.
let fillerBrands = 0;
const filler = (i) => ({
  id: `brand_01JG3Z8Q4W5E6R7T8Y9W0F${String(i).padStart(4, "0")}`,
  name: `Filler brand ${String(i).padStart(3, "0")}`,
});
function brandFilterRoute(req, url) {
  if (req.method !== "GET" || !url.pathname.startsWith("/admin/brands")) return undefined;
  const all = [...Array.from({ length: fillerBrands }, (_, i) => filler(i + 1)), ...BRANDS];
  const one = url.pathname.match(/^\/admin\/brands\/(brand_\w+)$/);
  if (one) {
    const found = all.find((b) => b.id === one[1]);
    return found ? [200, { brand: found }] : [404, { message: "Brand not found" }];
  }
  if (url.pathname !== "/admin/brands" || !fillerBrands) return undefined;
  const q = (url.searchParams.get("q") ?? "").toLowerCase();
  const found = all.filter((b) => b.name.toLowerCase().includes(q));
  const limit = Number(url.searchParams.get("limit") ?? 50);
  return [200, { brands: found.slice(0, limit), count: found.length }];
}

// --- Insights (issue 452): GET /admin/insights/sales, `reports.view`. The figures are fixed; the
// dates follow the request (default: the last 30 Dhaka days), and the period before is as long.
function salesRoute(req, url) {
  if (req.method !== "GET" || url.pathname !== "/admin/insights/sales") return undefined;
  if (!me.permissions.includes("reports.view")) {
    return [403, { message: "Your role does not allow this." }];
  }
  const DAY = 86400000;
  const shift = (d, n) =>
    new Date(Date.parse(`${d}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
  const today = new Date(Date.now() + 6 * 3600000).toISOString().slice(0, 10);
  const to = url.searchParams.get("to") ?? today;
  const from = url.searchParams.get("from") ?? shift(to, -29);
  const days = Math.round((Date.parse(to) - Date.parse(from)) / DAY) + 1;
  if (days > 366) return [400, { message: "A report covers at most 366 days." }];
  const prevTo = shift(from, -1);
  return [
    200,
    {
      from,
      to,
      previous: { from: shift(prevTo, -(days - 1)), to: prevTo },
      current: { orders: 48, revenue: 624000, average: 13000 },
      before: { orders: 40, revenue: 650000, average: 16250 },
      by_status: {
        new: 6,
        paid: 4,
        packed: 3,
        shipped: 5,
        delivered: 28,
        returns: 2,
        cancelled: 3,
      },
      top_products: [
        {
          id: "prod_01JG3Z8Q4W5E6R7T8Y9W0V1A2P",
          name: "Dome Camera 4MP",
          units: 30,
          revenue: 285000,
        },
        {
          id: "prod_01JG3Z8Q4W5E6R7T8Y9W0V1A3Q",
          name: "=cmd|' /C calc'!A0",
          units: 4,
          revenue: 96000,
        },
        { id: "prod_01JG3Z8Q4W5E6R7T8Y9W0V1A4R", name: null, units: 2, revenue: 3000 },
      ],
      top_brands: [
        { id: "brand_01JG3Z8Q4W5E6R7T8Y9W0V1B01", name: "Acme Vision", units: 30, revenue: 285000 },
        { id: null, name: null, units: 6, revenue: 99000 },
      ],
    },
  ];
}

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
    // The row names its brand (issue 2339).
    const row = { ...p, brand_name: BRANDS.find((b) => b.id === p.brand_id)?.name ?? null };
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

// --- Home, B01 Command Center (issue 2360): the reads of its tiles, answered as the real routes
// shape them, with fixed numbers. Each refuses a role without its right, as route-table.ts does.
const HOME_RIGHTS = {
  "/admin/order-queue": "orders.view",
  "/admin/unsettled-payments": "orders.view",
  "/admin/cod-cash": "payments.mark_paid",
  "/admin/system-status": "settings.view",
  "/admin/reviews": "reviews.moderate",
  "/admin/questions": "reviews.moderate",
  "/admin/demand/summary": "demand.view",
  "/admin/reorder-points/report": "stock.view",
  "/admin/audit": "audit.view",
};
function homeRoute(req, url) {
  const right = HOME_RIGHTS[url.pathname];
  if (req.method !== "GET" || !right) return undefined;
  // Home reads the queue's counts only (limit=1) and the whole log. The Orders and Customers
  // screens' lists and histories answer for themselves.
  const q = url.searchParams;
  if (url.pathname === "/admin/order-queue" && q.get("limit") !== "1") return undefined;
  if (url.pathname === "/admin/audit" && (q.has("entity_id") || q.has("product_id")))
    return undefined;
  if (!me.permissions.includes(right)) return [403, { message: "Your role does not allow this." }];
  const answers = {
    "/admin/order-queue": {
      orders: [],
      from: "2026-12-02",
      to: "2027-01-01",
      capped: false,
      count: 21,
      counts: {
        all: 21,
        new: 6,
        paid: 2,
        packed: 3,
        shipped: 4,
        delivered: 5,
        cancelled: 1,
        returns: 0,
      },
    },
    "/admin/unsettled-payments": { payments: [{}], unclear_refunds: [], notes: [{}] },
    "/admin/cod-cash": {
      orders: [{ amount: 12500 }, { amount: 3400 }, { amount: null }],
      paid_less: [],
    },
    "/admin/system-status": {
      checked_at: "2027-01-01T06:00:00.000Z",
      parts: {
        database: "ok",
        redis: "ok",
        search: "ok",
        email: "ok",
        storage: "ok",
        purge: "not_configured",
      },
      purge: { last_at: null, last_failed_at: null },
      email_test_mode: false,
      email_key_unreadable: false,
      order_alerts: true,
      emails: { waiting: 0, failed: 0, failed_days: 0 },
      deleted_locations_linked: [],
      private_files: 0,
    },
    "/admin/reviews": { reviews: [], count: 3, limit: 1, offset: 0 },
    "/admin/questions": { questions: [], count: 1, limit: 1, offset: 0 },
    "/admin/demand/summary": {
      alerts_active: 4,
      requests_open: 2,
      requests_called: 1,
      created_last_7d: 5,
    },
    "/admin/reorder-points/report": { generated_at: null, count: 0, items: [] },
    "/admin/audit": {
      entries: [
        {
          id: "audit_1",
          action: "price.update",
          entity_type: "variant",
          actor_email: "owner@example.com",
          created_at: new Date(Date.now() - 5 * 60_000).toISOString(),
        },
        {
          id: "audit_2",
          action: "order.cancel",
          entity_type: "order",
          actor_email: null,
          created_at: new Date(Date.now() - 3 * 3_600_000).toISOString(),
        },
      ],
      count: 2,
      limit: 6,
      offset: 0,
    },
  };
  return [200, answers[url.pathname]];
}

// --- Apps & integrations (issue 576): the three reads of the screen, shaped as the real routes
// answer. The email connector carries a masked key and field values on purpose: the e2e checks
// none of them reaches the page. Each read refuses a role without its right, as route-table.ts.
const APPS_RIGHTS = {
  "/admin/integrations": "integrations.keys.view_status",
  "/admin/seo/indexnow": "content.view",
  "/admin/seo/feeds": "content.view",
};
function appsRoute(req, url) {
  const right = APPS_RIGHTS[url.pathname];
  if (req.method !== "GET" || !right) return undefined;
  if (!me.permissions.includes(right)) return [403, { message: "Your role does not allow this." }];
  const field = (key, value, secret = false, options = null) => ({
    key,
    label: key,
    secret,
    required: false,
    value,
    removal: null,
    options,
  });
  const connector = (slug, name, category, configured, fields, test) => ({
    slug,
    name,
    category,
    edit_requires: null,
    configured,
    fields,
    last_test_at: test === null ? null : "2026-12-30T10:00:00.000Z",
    last_test_ok: test,
    last_test_message: test === null ? null : "FAKE-TEST-MESSAGE account fake-account@example.com",
  });
  const answers = {
    "/admin/integrations": {
      integrations: [
        connector(
          "email",
          "Transactional email (Brevo)",
          "messaging",
          true,
          [
            field("provider", "brevo", false, ["brevo"]),
            field("api_key", "••••9F3A", true),
            field("sender_email", "fake-sender@example.com"),
          ],
          true,
        ),
        connector(
          "ga4",
          "Google Analytics 4",
          "analytics",
          true,
          [field("measurement_id", "G-FAKE123")],
          null,
        ),
        connector(
          "pathao",
          "Pathao Courier",
          "couriers",
          true,
          [
            field("mode", "off", false, ["off", "sandbox", "live"]),
            field("client_secret", "••••77AB", true),
          ],
          null,
        ),
        connector(
          "steadfast",
          "Steadfast Courier",
          "couriers",
          true,
          [field("mode", "live", false, ["off", "live"]), field("api_key", "••••12CD", true)],
          false,
        ),
        connector(
          "meta",
          "Meta Pixel and Conversions API",
          "analytics",
          false,
          [field("pixel_id", null)],
          null,
        ),
      ],
    },
    "/admin/seo/indexnow": {
      enabled: true,
      key_url: "https://shop.example/fakeindexnowkey.txt",
      log: null,
    },
    "/admin/seo/feeds": { available: true, site_url: "https://shop.example", included: 120 },
  };
  return [200, answers[url.pathname]];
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
    doorCategory = false;
    uploads = 0;
    gaps = { no_price: false, no_category: false, stock_not_counted: false };
    slowMs = 0;
    slowListMs = 0;
    made = new Map(); // Add a new product (issue 2318)
    resetChecks(); // Data check banner (issue 2365)
    resetPrices();
    quantity = freshQuantity();
    pricesOn = false;
    priceCatalogue = freshPriceCatalogue();
    priceStock = freshPriceStock(); // Prices & stock (issue 2319)
    customers = freshCustomers();
    for (const p of products) p.status = STATUSES.get(p.id);
    BRANDS.length = SEEDED.brands;
    CATEGORIES.length = SEEDED.categories;
    resetPromotions(); // Promotions (issue 2391)
    resetBrands(); // Brands (issue 394)
    fillerBrands = 0; // Brand filter (issue 2339)
    orderWrites.clear(); // COD calls and staff notes (issue 2405)
    resetReturns(); // Returns board (issues 437, 440)
    staffState = freshStaff(); // Settings → Staff
    staffWrites.length = 0;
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
  if (req.method === "POST" && url.pathname === "/fake/brand-touch") {
    touchBrand(JSON.parse(raw));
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
  // Prices & stock (issue 2319): someone else's count, and the stock lock.
  if (req.method === "POST" && url.pathname === "/fake/prices/stock") {
    const { variant: vid, location, stocked } = JSON.parse(raw);
    const level = priceStock.levels.get(vid)?.[location];
    if (level) level.stocked = stocked;
    return send(res, 204);
  }
  if (req.method === "POST" && url.pathname === "/fake/prices/stock-read") {
    priceStock.readFails = !!JSON.parse(raw).fail;
    return send(res, 200, {});
  }
  if (req.method === "POST" && url.pathname === "/fake/prices/stock-lock") {
    priceStock.lock = !!JSON.parse(raw).on;
    return send(res, 204);
  }
  if (req.method === "GET" && url.pathname === "/fake/prices/stock") {
    return send(res, 200, priceStock.levels.get(url.searchParams.get("variant")) ?? null);
  }
  // Someone else changes a variant's shop price meanwhile: `{id, shop}`.
  if (req.method === "POST" && url.pathname === "/fake/prices/touch") {
    const { id: vid, shop } = JSON.parse(raw);
    const v = allVariants().find((x) => x.id === vid);
    if (v) v.shop = shop;
    return send(res, 204);
  }
  // Put on sale (issue 2390). Someone else changes a variant's open sale meanwhile: `{id, amount?,
  // sold_out?}`; `/fake/sale/warn` makes the next save answer with a warning.
  if (req.method === "POST" && url.pathname === "/fake/sale/touch") {
    const { id: vid, ...change } = JSON.parse(raw);
    const x = (sales.get(vid) ?? []).at(-1);
    if (x) Object.assign(x, change, { updated_at: saleStamp() });
    return send(res, 204);
  }
  if (req.method === "POST" && url.pathname === "/fake/sale/warn") {
    saleWarn = true;
    return send(res, 204);
  }
  if (req.method === "GET" && url.pathname === "/fake/prices/variant") {
    return send(res, 200, allVariants().find((v) => v.id === url.searchParams.get("id")) ?? null);
  }
  if (req.method === "POST" && url.pathname === "/fake/door-category") {
    doorCategory = true;
    return send(res, 204);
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
  // Someone else sets its categories: Medusa leaves `updated_at` as it was then.
  if (req.method === "POST" && url.pathname === "/fake/product/categories") {
    product.categories = CATEGORIES.filter((c) => JSON.parse(raw).ids.includes(c.id)).map(
      ({ id, name }) => ({ id, name }),
    );
    return send(res, 204);
  }
  if (req.method === "POST" && url.pathname === "/fake/brands") {
    fillerBrands = Number(JSON.parse(raw).fillers) || 0;
    return send(res, 204);
  }
  if (req.method === "POST" && url.pathname === "/fake/slow") {
    const slow = JSON.parse(raw);
    slowMs = slow.ms ?? 0;
    slowListMs = slow.listMs ?? 0;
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
  const homeAnswer = homeRoute(req, url); // Home, B01 (issue 2360)
  if (homeAnswer) return send(res, ...homeAnswer);
  const appsAnswer = appsRoute(req, url); // Apps & integrations (issue 576)
  if (appsAnswer) return send(res, ...appsAnswer);
  if (req.method === "POST") bodies.set(url.pathname, body);
  // The list's bulk bar (issue 2360): as the route table, catalogue.edit changes a status.
  if (req.method === "POST" && url.pathname === "/admin/products/batch") {
    if (!me.permissions.includes("catalogue.edit")) {
      return send(res, 403, { message: "Your role does not allow this." });
    }
    if (slowMs) await new Promise((r) => setTimeout(r, slowMs));
    const updated = [];
    for (const change of body?.update ?? []) {
      const p = products.find((x) => x.id === change.id);
      if (p && change.status) p.status = change.status;
      if (p) updated.push({ id: p.id, status: p.status });
    }
    return send(res, 200, { created: [], updated, deleted: { ids: [] } });
  }
  const branded = brandsRoute(req, url, body ?? {}, me); // Brands (issue 394)
  if (branded) return send(res, ...branded);
  const promoted = promotionsRoute(req, url, body, { me, catalogue: products });
  if (promoted) return send(res, promoted[0], promoted[1]);
  const stocked = pricesOn && priceStockRoute(req, url, body); // Prices & stock (issue 2319)
  if (stocked) return send(res, stocked[0], stocked[1]);
  const priced = priceTableRoute(req, url, body);
  if (priced) return send(res, priced[0], priced[1]);
  // The order's invoice (issue 2406): a tiny PDF, orders.view, as invoice.pdf/route.ts sends it.
  const invoice = url.pathname.match(/^\/admin\/orders\/(order_\w+)\/invoice\.pdf$/);
  if (req.method === "GET" && invoice) {
    if (!can("orders.view")) return send(res, 403, { type: "not_allowed", message: "Not allowed" });
    const order = ORDERS_LIST.find((o) => o.id === invoice[1]);
    if (!order) return send(res, 404, { type: "not_found", message: "Order not found" });
    res.writeHead(200, {
      "content-type": "application/pdf",
      "content-disposition": `inline; filename="invoice-${order.display_id}.pdf"`,
      "cache-control": "private, no-store",
    });
    return res.end(`%PDF-1.4\n% ${url.searchParams.get("locale")} ${order.display_id}\n%%EOF\n`);
  }
  const returned = returnsRoute(req, url, body); // Returns board (issues 437, 440)
  if (returned) return send(res, ...returned);
  const orderAnswer = orderWriteRoute(req, url, body) ?? ordersRoute(req, url); // Orders (2360, 2405)
  if (orderAnswer) return send(res, ...orderAnswer);
  const madeAnswer = newProductRoute(req, url, body); // Add a new product (issue 2318)
  if (madeAnswer) return send(res, ...madeAnswer);
  if (pricesRoute(req, url, body, res)) return;
  if (await seoRoute(req, url, body, res)) return;
  const saleAnswer = await saleRoute(req, url, body);
  if (saleAnswer) return send(res, ...saleAnswer);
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
  if (customersRoute(req, url, res)) return;
  if (staffRoute(req, url, body, res)) return; // Settings → Staff
  if (req.method === "GET" && url.pathname === "/admin/products-overview") {
    // The products list (issue 382) always names a tab; the product screen's check does not.
    if (url.searchParams.has("tab")) {
      if (slowListMs) await new Promise((r) => setTimeout(r, slowListMs));
      const [status, answer] = overview(url.searchParams);
      return send(res, status, answer);
    }
    // As the real route: q is at most 100 characters.
    if ((url.searchParams.get("q") ?? "").length > 100) return send(res, 400, { message: "q" });
    // `/fake/gaps {no_row: true}`: the search does not find the product.
    const one = url.searchParams.get("id");
    if (gaps.no_row || (one && one !== PRODUCT_ID))
      return send(res, 200, { products: [], count: 0 });
    // `{crowded}`: a search by text finds more products than one answer holds.
    if (gaps.crowded && !one) {
      const others = Array.from({ length: 100 }, (_, i) => ({ id: `prod_other${i}` }));
      return send(res, 200, { products: others, count: 101 });
    }
    return send(res, 200, {
      products: [
        {
          id: PRODUCT_ID,
          // As lib/products-overview.ts reads them from the product and its check (issue 2370).
          needs_photo: product.metadata.needs_photo === true || !product.thumbnail,
          missing_content: !product.description.trim(),
          content_status: "unique",
          noindex: product.metadata.seo_noindex === true,
          needs_check: productCheck?.status === "open",
          possible_duplicates: twins.length > 0,
          ...gaps,
          no_category: product.categories.length === 0,
        },
      ],
      count: 1,
    });
  }
  const salesAnswer = salesRoute(req, url);
  if (salesAnswer) return send(res, salesAnswer[0], salesAnswer[1]);
  const brandAnswer = brandFilterRoute(req, url);
  if (brandAnswer) return send(res, brandAnswer[0], brandAnswer[1]);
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
  // The activity card (issue 2364): the audit log of one product, with its variants and stock
  // (issue 2437). Without cost.view the API leaves the cost changes out and strips the Owner's reason.
  if (req.method === "GET" && url.pathname === "/admin/audit") {
    if (!can("audit.view")) return send(res, 403, { type: "not_allowed", message: "Not allowed" });
    const all = url.searchParams.get("product_id") === PRODUCT_ID ? AUDIT : [];
    const entries = can("cost.view")
      ? all
      : all
          .filter((e) => !e.action.startsWith("cost."))
          .map((e) => ({ ...e, after: e.after && { ...e.after, below_margin_reason: undefined } }));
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
// `/fake/pricing {variant?, ...}` sets a variant's prices (someone else changes them meanwhile), with
// `pct` the minimum margin;
// `/fake/variants {two: true}` gives the product a second variant.
const VARIANT_2 = "variant_01JG3Z8Q4W5E6R7T8Y9W0V1V02";
const MAX_SHOP_PRICE = 100_000_000;
let prices = new Map();
// Put on sale (issue 2390): the variant's own sales, oldest first, as variant-sale.ts keeps them.
let sales = new Map();
/** `/fake/sale/warn`: the next save answers with the sold-out check's warning. */
let saleWarn = false;
let saleVersion = 0;
const saleStamp = () => new Date(Date.UTC(2027, 0, 1, 0, 0, ++saleVersion)).toISOString();

function freshPrices() {
  return {
    shop: 18500,
    region: null,
    special: 0,
    card: 19425,
    cfp: false,
    cost: 16000,
    updated: "2026-12-30T10:00:00.000Z",
  };
}

function resetPrices() {
  sales = new Map();
  saleWarn = false;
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
    special_prices: v.special,
    card_amount: v.card,
    call_for_price: v.cfp,
    price_updated_at: v.updated,
  };
  if (can("cost.view")) {
    out.cost_amount = v.cost;
    out.margin_pct =
      v.cost !== null && paid ? Math.round(((paid - v.cost) / paid) * 1000) / 10 : null;
    out.min_margin_pct = v.pct ?? 10;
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
  if (quantityPricesRoute(req, url, body, res)) return true;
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
      v.special = 0;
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
    const refusal = setShopPrice(v, body, v.pct ?? 10);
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

// --- Quantity prices of the product screen (issue 2366) ---
// GET/POST /admin/variants/:id/quantity-prices as the real route (issue 905): `enabled` is the
// shop's flag, tiers are checked as assertSaneTiers against the variant's own shop price.
// `/fake/quantity-prices {enabled?, restricted?, variant?, tiers?, list?, other_lists?}` sets them (someone else changes them).
let quantity = freshQuantity();
function freshQuantity() {
  return {
    enabled: true,
    delayMs: 0,
    restricted: false,
    // Its own price list, and others that sell the variant too (issue 2442).
    lists: { list: null, other_lists: [] },
    tiers: new Map([[VARIANT_ID, [{ min_quantity: 5, amount: 18000 }]]]),
  };
}
function quantityView(id) {
  const v = prices.get(id);
  return {
    quantity_prices: {
      enabled: quantity.enabled,
      amount: v.shop,
      tiers: quantity.tiers.get(id) ?? [],
      restricted: quantity.restricted,
      ...quantity.lists,
    },
  };
}
function saneTiers(tiers, base) {
  if (!Array.isArray(tiers) || tiers.length > 4) return "tiers";
  let q = 1;
  let a = base;
  for (const t of tiers) {
    const keys = Object.keys(t ?? {})
      .sort()
      .join();
    if (keys !== "amount,min_quantity") return "shape";
    if (!Number.isInteger(t.min_quantity) || t.min_quantity < 2 || t.min_quantity > 100_000)
      return "quantity";
    if (!Number.isInteger(t.amount) || t.amount < 1) return "amount";
    if (a === null) return "Bulk prices need a normal price. Set the price first.";
    if (t.min_quantity <= q) return "Each bulk price must start at a higher quantity.";
    if (t.amount >= a) return "Each bulk price must be lower than the one before it.";
    q = t.min_quantity;
    a = t.amount;
  }
  return null;
}
function quantityPricesRoute(req, url, body, res) {
  if (req.method === "POST" && url.pathname === "/fake/quantity-prices") {
    if (typeof body.enabled === "boolean") quantity.enabled = body.enabled;
    if (typeof body.restricted === "boolean") quantity.restricted = body.restricted;
    if (typeof body.delayMs === "number") quantity.delayMs = body.delayMs;
    for (const k of ["list", "other_lists"]) if (body[k]) quantity.lists[k] = body[k];
    if (body.tiers) quantity.tiers.set(body.variant ?? VARIANT_ID, body.tiers);
    send(res, 204);
    return true;
  }
  const m = url.pathname.match(/^\/admin\/variants\/([\w-]+)\/quantity-prices$/);
  if (!m) return false;
  const id = m[1];
  if (!prices.has(id)) return (send(res, 404, { message: "Variant not found" }), true);
  if (req.method === "GET") {
    if (!can("prices.view")) refused(res, ["prices.view"]);
    else send(res, 200, quantityView(id));
    return true;
  }
  if (req.method === "POST") {
    if (!can("prices.edit")) return (refused(res, ["prices.edit"]), true);
    if (quantity.restricted) {
      const message = "Nothing was saved. At least one bulk price is for one group only.";
      send(res, 409, { type: "not_allowed", code: "restricted_prices", message });
      return true;
    }
    if (!quantity.enabled) {
      return (send(res, 400, { type: "not_allowed", message: "Bulk prices are off." }), true);
    }
    const sorted = [...(body.tiers ?? [])].sort((x, y) => x.min_quantity - y.min_quantity);
    const bad = saneTiers(sorted, prices.get(id).shop);
    if (bad) return (send(res, 400, { type: "invalid_data", message: bad }), true);
    if ("below_margin_reason" in body && me.role !== "owner") return (refused(res, []), true);
    const had = (quantity.tiers.get(id) ?? []).map((t) => t.amount);
    const lower = sorted.map((t) => t.amount).filter((a) => !had.some((h) => h <= a));
    const { pct = 10 } = prices.get(id);
    const margin = marginRefusal(prices.get(id), lower, pct, body.below_margin_reason);
    if (margin) return (send(res, ...margin), true);
    quantity.tiers.set(id, sorted);
    const answer = quantityView(id);
    setTimeout(() => send(res, 200, answer), quantity.delayMs);
    return true;
  }
  return false;
}

// --- Put on sale (issue 2390): GET/POST/DELETE /admin/variants/:id/sale, as the server answers.
// Dates without an offset are Dhaka times; below cost plus the 10% minimum margin only the Owner,
// with a reason (409 below_margin otherwise).
const dhaka = (s) => new Date(/[Zz]|[+-]\d{2}:\d{2}$/.test(s) ? s : `${s}:00+06:00`);
function saleState(x, now) {
  if (x.status !== "active") return "cancelled";
  if (new Date(x.ends_at) <= now) return "ended";
  if (new Date(x.starts_at) > now) return "upcoming";
  return "current";
}
function saleView(id) {
  const v = prices.get(id);
  const paid = v.cfp ? null : (v.region ?? v.shop);
  const now = new Date();
  const out = {
    variant_id: id,
    paid_amount: paid,
    call_for_price: v.cfp,
    sales: [...(sales.get(id) ?? [])].reverse().map((x) => ({
      price_list_id: x.id,
      updated_at: x.updated_at,
      state: saleState(x, now),
      starts_at: x.starts_at,
      ends_at: x.ends_at,
      amount: x.amount,
      percent: paid ? Math.round(((paid - x.amount) / paid) * 1000) / 10 : null,
      flash: x.flash ? { quantity: x.flash.quantity, sold_out: x.sold_out === true } : null,
    })),
    other_sales: [],
  };
  if (can("cost.view")) {
    out.margin = {
      cost_amount: v.cost,
      min_margin_pct: 10,
      lowest_allowed_amount: v.cost === null ? null : Math.ceil((v.cost * 100) / 90),
    };
  }
  return { sale: out };
}
async function saleRoute(req, url, body) {
  const m = url.pathname.match(/^\/admin\/variants\/([\w-]+)\/sale$/);
  if (!m) return null;
  const id = m[1];
  const v = prices.get(id);
  if (!v) return [404, { message: "Variant not found" }];
  if (req.method === "GET") {
    return can("prices.view") ? [200, saleView(id)] : [403, { message: "Not allowed" }];
  }
  if (!can("prices.edit")) return [403, { type: "not_allowed", message: "Not allowed" }];
  // A save is checked against the margin: it needs cost.view as well (as the real route table).
  if (req.method === "POST" && !can("cost.view")) {
    return [403, { type: "not_allowed", message: "Not allowed" }];
  }
  if (req.method === "POST" && "below_margin_reason" in body && me.role !== "owner") {
    return [403, { type: "not_allowed", message: "Not allowed" }];
  }
  if (slowMs) await new Promise((r) => setTimeout(r, slowMs));
  const list = sales.get(id) ?? [];
  const now = new Date();
  const open = list.find((x) => ["current", "upcoming"].includes(saleState(x, now)));
  // The editor's `expected` (POST body, DELETE query) must still name the open sale.
  const expected =
    req.method === "DELETE"
      ? url.searchParams.has("price_list_id")
        ? {
            price_list_id: url.searchParams.get("price_list_id") || null,
            updated_at: url.searchParams.get("updated_at") || null,
          }
        : undefined
      : body.expected;
  if (req.method === "DELETE") bodies.set(`${url.pathname}#delete`, expected ?? null);
  if (
    expected &&
    (expected.price_list_id !== (open?.id ?? null) ||
      expected.updated_at !== (open?.updated_at ?? null))
  ) {
    return [409, { type: "not_allowed", code: "sale_changed", message: "changed" }];
  }
  if (req.method === "DELETE") {
    if (open) {
      if (saleState(open, now) === "current") open.ends_at = now.toISOString();
      else open.status = "draft";
      open.updated_at = saleStamp();
    }
    return [200, saleView(id)];
  }
  if (req.method !== "POST") return null;
  const paid = v.cfp ? null : (v.region ?? v.shop);
  const bad = (message) => [400, { type: "invalid_data", message }];
  if ((body.sale_amount === undefined) === (body.percent === undefined)) return bad("one of");
  if (v.cfp) return bad("This variant is call for price.");
  const amount = body.sale_amount ?? Math.round((paid * (100 - body.percent)) / 100);
  if (amount < 1 || amount >= paid) return bad("The sale price must be lower.");
  const starts = dhaka(body.starts_at);
  const ends = dhaka(body.ends_at);
  if (Number.isNaN(starts.getTime()) || Number.isNaN(ends.getTime()) || ends <= starts) {
    return bad("dates");
  }
  if (ends <= now) return bad("The end must be in the future.");
  if (v.cost !== null && amount * 90 < v.cost * 100 && !body.below_margin_reason) {
    return [409, { type: "not_allowed", code: "below_margin", message: "below margin" }];
  }
  const fields = {
    status: "active",
    starts_at: starts.toISOString(),
    ends_at: ends.toISOString(),
    amount,
    flash: body.flash ?? null,
    sold_out: false,
    updated_at: saleStamp(),
  };
  if (open) Object.assign(open, fields);
  else sales.set(id, [...list, { id: `plist_${list.length + 1}`, ...fields }]);
  if (saleWarn) {
    saleWarn = false;
    return [200, { ...saleView(id), warning: "Saved. The sold-out check did not run." }];
  }
  return [200, saleView(id)];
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
const audit = (n, action, actor, at, before, after, about = PRODUCT_ID) => ({
  id: `audit_01JG3Z8Q4W5E6R7T8Y9W0V1E0${n}`,
  actor_user_id: actor ? `user_${n}` : null,
  actor_email: actor?.email ?? null,
  actor_role: actor?.role ?? null,
  breakglass: false,
  action,
  entity_type: action.startsWith("products.") ? "products" : "product",
  entity_id: about,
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
  audit(
    8,
    "price.sale.update",
    { email: "owner@example.com", role: "owner" },
    "2026-12-29T12:00:00.000Z",
    null,
    {
      amount: 17000,
      ends_at: "2027-01-20T12:00:00.000Z",
      below_margin_reason: "Clearing old stock",
    },
    VARIANT_ID,
  ),
  audit(
    7,
    "price.update",
    { email: "manager@example.com", role: "manager" },
    "2026-12-29T11:00:00.000Z",
    { prices: [{ amount: 19000, currency_code: "bdt" }] },
    { prices: [{ amount: 18500, currency_code: "bdt" }] },
    VARIANT_ID,
  ),
  audit(
    6,
    "cost.update",
    { email: "owner@example.com", role: "owner" },
    "2026-12-29T10:00:00.000Z",
    { cost_amount: 15500 },
    { cost_amount: 16000 },
    VARIANT_ID,
  ),
  audit(
    5,
    "stock.adjust",
    { email: "warehouse@example.com", role: "warehouse_stock" },
    "2026-12-29T09:00:00.000Z",
    { stocked_quantity: 3 },
    { stocked_quantity: 7 },
    `${ITEM_ID}:${LOCATIONS[0].id}`,
  ),
  audit(1, "products.create", null, "2026-12-29T08:00:00.000Z", null, null),
];

// --- Orders (issue 2360): the shapes of GET /admin/order-queue (apps/backend/src/api/admin/
// order-queue/route.ts and lib/order-queue.ts toRow), Medusa's GET /admin/orders (list and one
// order) and GET /admin/audit. The queue filters, counts and pages here as the route does.
const QUEUE_NOW = Date.now();
const NAMES = [
  "Arif Hossain",
  "Mitu Akter",
  "Rahim Uddin",
  "Nusrat Jahan",
  "Karim Traders",
  "Sadia Islam",
  "Imran Khan",
  "Tania Rahman",
];
const DISTRICTS = ["Khulna", "Chattogram", "Sylhet", "Rajshahi"];
const STAGES = [
  "new",
  "new",
  "paid",
  "packed",
  "shipped",
  "delivered",
  "delivered",
  "returns",
  "cancelled",
];
const ORDER_PRODUCTS = [
  ["4MP Dome Camera", 3690],
  ["8-Port PoE Switch", 6800],
  ["2TB Surveillance Disk", 7400],
  ["Coaxial Cable 90 m", 2450],
];
const orderId = (i) => `order_01JG3Z8Q4W5E6R7T8Y9W0V${String(1000 + i)}`;
function freshOrders() {
  return Array.from({ length: 64 }, (_, i) => {
    const status = STAGES[i % STAGES.length];
    const payment = i % 4 === 3 ? "other" : i % 7 === 5 ? "showroom" : "cod";
    const delivery = i % 6 === 4 ? "pickup" : i % 3 === 0 ? "outside_dhaka" : "inside_dhaka";
    const sent =
      ["shipped", "delivered", "returns"].includes(status) || (status === "packed" && i % 2 === 0);
    // #1095 goes with the shop's own people (no tracking number).
    const courier =
      delivery !== "pickup" && sent
        ? i === 5
          ? "Own delivery"
          : i % 2
            ? "Pathao"
            : "Steadfast"
        : null;
    const count = 1 + (i % 3);
    const items = Array.from({ length: count }, (_, k) => {
      const [title, price] = ORDER_PRODUCTS[(i + k) % ORDER_PRODUCTS.length];
      return { id: `ordli_${i}_${k}`, title, quantity: 1 + ((i + k) % 2), unit_price: price };
    });
    // #1097 has a ৳100 coupon on its first line.
    const coupon = i === 3 ? 100 : 0;
    const total =
      items.reduce((t, it) => t + it.quantity * it.unit_price, 0) -
      coupon +
      (delivery === "pickup" ? 0 : 120);
    const name = NAMES[i % NAMES.length];
    const district =
      delivery === "pickup"
        ? null
        : delivery === "inside_dhaka"
          ? "Dhaka"
          : DISTRICTS[i % DISTRICTS.length];
    return {
      id: orderId(i),
      display_id: 1100 - i,
      // Newest first: 12 minutes, then about 3 hours apart.
      created_at: new Date(QUEUE_NOW - (12 + i * 190) * 60_000).toISOString(),
      customer: name,
      phone: `0171${String(1000000 + i * 7919).slice(-7)}`,
      district,
      address: district ? `House ${i + 3}, Road ${i % 9}, ${district}` : null,
      items: items.map(({ title, quantity }) => ({ title, quantity })),
      total,
      payment,
      paid: payment !== "cod" ? status !== "new" && status !== "cancelled" : status === "delivered",
      // #1094 went down in price after it was paid (issue 2522).
      paid_too_much: i === 6 ? 500 : 0,
      cod_call:
        payment === "cod" && status === "new" ? [null, "confirmed", "no_answer"][i % 3] : null,
      delivery,
      courier,
      tracking_number: courier && courier !== "Own delivery" ? `DX${String(50000 + i)}` : null,
      status,
      stock_short: status === "paid" && i % 2 === 0,
      to_pack: ["new", "paid"].includes(status)
        ? items.map(({ id, quantity }) => ({ id, quantity }))
        : [],
      _items: items,
      _coupon: coupon,
    };
  });
}
// #20140 is the Customers screen's (issue 2397) Rahim Ahmed's newest order: the screen links
// to it, so it is in the queue too. Older than the 64 above, so it comes last.
const RAHIM_ORDER = {
  id: "order_01JG3Z8Q4W5E6R7T8Y9W0V0001",
  display_id: 20140,
  created_at: new Date(QUEUE_NOW - 9 * 86_400_000).toISOString(),
  customer: "Rahim Ahmed",
  phone: "01711000001",
  district: "Dhaka",
  address: "House 12, Road 4, Dhanmondi, Dhaka",
  items: [{ title: "8-camera package", quantity: 1 }],
  total: 68500,
  payment: "cod",
  paid: false,
  paid_too_much: 0,
  cod_call: null,
  delivery: "inside_dhaka",
  courier: null,
  tracking_number: null,
  status: "new",
  stock_short: false,
  to_pack: [{ id: "ordli_rahim_0", quantity: 1 }],
  _items: [{ id: "ordli_rahim_0", title: "8-camera package", quantity: 1, unit_price: 68380 }],
  _coupon: 0,
};
const ORDERS_LIST = [...freshOrders(), RAHIM_ORDER];
const QUEUE_TABS = ["all", "new", "paid", "packed", "shipped", "delivered", "cancelled", "returns"];
const publicRow = (row) =>
  Object.fromEntries(Object.entries(row).filter(([k]) => !k.startsWith("_")));
const dhakaDay = (ms) => new Date(ms + 6 * 3600_000).toISOString().slice(0, 10);

function queueMatches(r, q) {
  if (q.get("payment") && r.payment !== q.get("payment")) return false;
  if (q.get("delivery") && r.delivery !== q.get("delivery")) return false;
  if (q.get("district") && r.district !== q.get("district")) return false;
  const call = q.get("cod_call");
  if (call && (r.payment !== "cod" || (r.cod_call ?? "none") !== call)) return false;
  const courier = q.get("courier");
  if (courier) {
    if (r.delivery === "pickup") return false;
    if (r.courier !== (courier === "none" ? null : courier)) return false;
  }
  return true;
}

function detailOf(r) {
  const written = orderWrites.get(r.id) ?? { staff_notes: [], cod_call: [] };
  const [first_name, ...rest] = (r.customer ?? "").split(" ");
  const sent = !!r.courier || ["shipped", "delivered"].includes(r.status);
  const packed = sent || r.status === "packed";
  const at = (min) => new Date(Date.parse(r.created_at) + min * 60_000).toISOString();
  return {
    id: r.id,
    display_id: r.display_id,
    created_at: r.created_at,
    email: `${first_name.toLowerCase()}@example.com`,
    total: r.total,
    // Medusa's amounts: item_total is after the discount (VAT inside); orderAmounts adds it back.
    item_total: r.total - (r.delivery === "pickup" ? 0 : 120),
    item_discount_total: r._coupon,
    shipping_total: r.delivery === "pickup" ? 0 : 120,
    credit_line_total: 0,
    promotions: r._coupon ? [{ id: "promo_1", code: "SAVE100", is_automatic: false }] : [],
    shipping_methods: [{ tax_lines: [] }],
    metadata: withWrites(written, {
      staff_notes:
        r.display_id % 2 === 0
          ? [
              {
                text: "Customer asked for an evening delivery.",
                staff_id: "user_1",
                staff_name: "Sabbir",
                at: at(20),
              },
            ]
          : [],
      ...(r.payment === "cod" && r.cod_call
        ? {
            cod_call: [
              {
                outcome: r.cod_call,
                note: "Called from the shop phone.",
                staff_id: "user_1",
                staff_email: "staff@example.com",
                at: at(30),
              },
            ],
          }
        : {}),
    }),
    items: r._items.map((it, k) => ({
      ...it,
      product_title: it.title,
      variant_title: "Default variant",
      variant_sku: `SKU-${it.id.slice(-3)}`,
      thumbnail: null,
      original_total: it.quantity * it.unit_price,
      total: it.quantity * it.unit_price - (k === 0 ? r._coupon : 0),
      adjustments:
        k === 0 && r._coupon
          ? [
              {
                code: "SAVE100",
                promotion_id: "promo_1",
                is_tax_inclusive: true,
                amount: r._coupon,
              },
            ]
          : [],
      tax_lines: [],
      detail: { return_received_quantity: 0, return_dismissed_quantity: 0 },
    })),
    shipping_address:
      r.delivery === "pickup"
        ? { first_name, last_name: rest.join(" "), phone: r.phone }
        : {
            first_name,
            last_name: rest.join(" "),
            phone: r.phone,
            address_1: `House ${r.display_id % 40}`,
            address_2: null,
            city: r.district,
            province: null,
            postal_code: null,
          },
    fulfillments: packed
      ? [
          {
            id: `ful_${r.display_id}`,
            created_at: at(120),
            shipped_at: sent ? at(240) : null,
            delivered_at: r.status === "delivered" ? at(2000) : null,
            canceled_at: null,
            // The parcel keeps the courier's code, as the shipment hook writes it.
            metadata: r.courier
              ? { courier: r.courier === "Own delivery" ? "own_delivery" : r.courier.toLowerCase() }
              : {},
            labels: r.tracking_number ? [{ tracking_number: r.tracking_number }] : [],
          },
        ]
      : [],
  };
}

// --- COD call and staff note (issue 2405): POST /admin/orders/:id/cod-call and /notes append to
// the order's metadata lists, as workflows/orders/append-*.ts do (orders.edit; 400 on a bad body).
const orderWrites = new Map();
const COD_OUTCOMES = ["confirmed", "no_answer", "call_again", "cancel_requested"];
function withWrites(written, metadata) {
  return {
    ...metadata,
    staff_notes: [...(metadata.staff_notes ?? []), ...written.staff_notes],
    ...(metadata.cod_call || written.cod_call.length
      ? { cod_call: [...(metadata.cod_call ?? []), ...written.cod_call] }
      : {}),
  };
}
function orderWriteRoute(req, url, body) {
  const m = url.pathname.match(/^\/admin\/orders\/(order_\w+)\/(cod-call|notes)$/);
  if (req.method !== "POST" || !m) return null;
  if (!can("orders.edit")) return [403, { type: "not_allowed", message: "Not allowed" }];
  if (!ORDERS_LIST.some((o) => o.id === m[1])) {
    return [404, { type: "not_found", message: "Order not found" }];
  }
  const keys = Object.keys(body ?? {})
    .sort()
    .join();
  const written = orderWrites.get(m[1]) ?? { staff_notes: [], cod_call: [] };
  const at = new Date().toISOString();
  if (m[2] === "cod-call") {
    const note = typeof body?.note === "string" ? body.note.trim() : "";
    if (
      !["note,outcome", "outcome"].includes(keys) ||
      !COD_OUTCOMES.includes(body.outcome) ||
      note.length > 500
    ) {
      return [400, { type: "invalid_data", message: "Invalid request" }];
    }
    written.cod_call.push({
      outcome: body.outcome,
      note,
      staff_id: "user_1",
      staff_email: "me@example.com",
      at,
    });
  } else {
    const text = typeof body?.text === "string" ? body.text.trim() : "";
    if (keys !== "text" || !text || text.length > 1000) {
      return [400, { type: "invalid_data", message: "Invalid request" }];
    }
    written.staff_notes.push({ text, staff_id: "user_1", staff_name: "Me", at });
  }
  orderWrites.set(m[1], written);
  return m[2] === "cod-call"
    ? [200, { order_id: m[1], cod_call: written.cod_call }]
    : [200, { order_id: m[1], staff_notes: written.staff_notes }];
}

function ordersRoute(req, url) {
  if (req.method !== "GET") return null;
  const q = url.searchParams;
  if (url.pathname === "/admin/order-queue") {
    if (!can("orders.view")) return [403, { type: "not_allowed", message: "Not allowed" }];
    const tab = q.get("tab") ?? "all";
    if (!QUEUE_TABS.includes(tab)) return [400, { type: "invalid_data", message: "tab" }];
    const limit = Number(q.get("limit") ?? 50);
    const offset = Number(q.get("offset") ?? 0);
    const limited = !can("customers.export");
    // query.ts: a role without customers.export reads the first 200 rows, 31 days at a time.
    if (limited && offset + limit > 200) {
      return [
        403,
        {
          type: "not_allowed",
          message: "Your role sees the first 200 rows of this list only. Use the filters.",
        },
      ];
    }
    // The date range (Dhaka days, both included), as loadQueue reads it.
    const inRange = (r) => {
      const day = dhakaDay(Date.parse(r.created_at));
      return (!q.get("from") || day >= q.get("from")) && (!q.get("to") || day <= q.get("to"));
    };
    const filtered = ORDERS_LIST.filter((r) => inRange(r) && queueMatches(r, q));
    const rows = tab === "all" ? filtered : filtered.filter((r) => r.status === tab);
    const counts = Object.fromEntries(QUEUE_TABS.map((t) => [t, 0]));
    counts.all = filtered.length;
    for (const r of filtered) counts[r.status] += 1;
    const names = (key) => [...new Set(ORDERS_LIST.map((r) => r[key]).filter(Boolean))].sort();
    return [
      200,
      {
        orders: rows.slice(offset, offset + limit).map((r) => {
          const calls = orderWrites.get(r.id)?.cod_call ?? [];
          return { ...publicRow(r), cod_call: calls.at(-1)?.outcome ?? r.cod_call };
        }),
        count: rows.length,
        offset,
        limit,
        counts,
        districts: names("district"),
        couriers: names("courier"),
        capped: false,
        from: limited ? dhakaDay(QUEUE_NOW - 30 * 86_400_000) : (q.get("from") ?? undefined),
        to: limited ? dhakaDay(QUEUE_NOW) : (q.get("to") ?? undefined),
      },
    ];
  }
  if (url.pathname === "/admin/orders") {
    // A customer's orders are the Customers screen's (issue 2397).
    if (q.has("customer_id")) return null;
    if (!can("orders.view")) return [403, { type: "not_allowed", message: "Not allowed" }];
    const text = (q.get("q") ?? "").trim().toLowerCase();
    const limit = Number(q.get("limit") ?? 20);
    const hits = ORDERS_LIST.filter(
      (r) =>
        !text ||
        String(r.display_id) === text ||
        r.customer.toLowerCase().includes(text) ||
        r.phone.includes(text),
    );
    return [
      200,
      {
        orders: hits.slice(0, limit).map((r) => {
          const d = detailOf(r);
          return {
            id: d.id,
            display_id: d.display_id,
            created_at: d.created_at,
            total: d.total,
            shipping_address: {
              first_name: d.shipping_address.first_name,
              last_name: d.shipping_address.last_name,
              city: d.shipping_address.city ?? null,
            },
          };
        }),
        count: hits.length,
        offset: 0,
        limit,
      },
    ];
  }
  const one = url.pathname.match(/^\/admin\/orders\/(order_\w+)$/);
  if (one) {
    if (!can("orders.view")) return [403, { type: "not_allowed", message: "Not allowed" }];
    const r = ORDERS_LIST.find((o) => o.id === one[1]);
    return r
      ? [200, { order: detailOf(r) }]
      : [404, { type: "not_found", message: "Order not found" }];
  }
  if (url.pathname === "/admin/audit") {
    // Only an order's history; other screens answer for theirs.
    if (!(q.get("entity_id") ?? "").startsWith("order_")) return null;
    if (!can("audit.view")) return [403, { type: "not_allowed", message: "Not allowed" }];
    const r = ORDERS_LIST.find((o) => o.id === q.get("entity_id"));
    const entries = r
      ? [
          {
            id: "aud_2",
            actor_user_id: "user_1",
            actor_email: "staff@example.com",
            actor_role: "owner",
            breakglass: false,
            action: "order.note",
            entity_type: "order",
            entity_id: r.id,
            created_at: r.created_at,
          },
          {
            id: "aud_1",
            actor_user_id: null,
            actor_email: null,
            actor_role: null,
            breakglass: false,
            action: "order.placed",
            entity_type: "order",
            entity_id: r.id,
            created_at: r.created_at,
          },
        ]
      : [];
    return [200, { entries, count: entries.length }];
  }
  return null;
}

server.listen(port, "127.0.0.1");

// --- Customers (issue 422): Medusa's customer list and one customer, with its summary, orders,
// quotations and audit entries, in the shapes the real routes answer with. ---
const CUS = (n) => `cus_01JG3Z8Q4W5E6R7T8Y9W0V${String(n).padStart(4, "0")}`;
/** Rahim Ahmed: an account with orders, an address, a quotation and activity. */
const RAHIM = CUS(1);
/** A guest who ordered once without an account. */
const GUEST = CUS(2);
const FIRST = [
  "Rahim",
  "Karim",
  "Sadia",
  "Nusrat",
  "Imran",
  "Mitu",
  "Arif",
  "Tania",
  "Sabbir",
  "Farhana",
];
const LAST = ["Ahmed", "Hossain", "Islam", "Rahman", "Chowdhury", "Khan", "Akter", "Uddin"];
const DAY = 24 * 60 * 60 * 1000;
let customers = freshCustomers();
function freshCustomers() {
  const now = Date.now();
  const list = [
    {
      id: RAHIM,
      email: "rahim@example.com",
      first_name: "Rahim",
      last_name: "Ahmed",
      company_name: null,
      phone: "01711000001",
      has_account: true,
      created_at: new Date(now - 2 * DAY).toISOString(),
      addresses: [
        {
          id: "cuaddr_01JG3Z8Q4W5E6R7T8Y9W0VA001",
          address_name: "Home",
          first_name: "Rahim",
          last_name: "Ahmed",
          company: null,
          address_1: "House 12, Road 5",
          address_2: null,
          city: "Mirpur",
          province: "Dhaka",
          postal_code: "1216",
          country_code: "bd",
          phone: "01711000001",
          is_default_shipping: true,
          is_default_billing: true,
        },
      ],
    },
    {
      id: GUEST,
      email: "guest.buyer@example.com",
      first_name: "Karim",
      last_name: "Traders",
      company_name: "Karim Traders",
      phone: "01811000002",
      has_account: false,
      created_at: new Date(now - 20 * DAY).toISOString(),
      addresses: [],
    },
  ];
  for (let n = 3; n <= 230; n += 1) {
    list.push({
      id: CUS(n),
      email: n % 7 === 0 ? null : `customer${n}@example.com`,
      first_name: n % 11 === 0 ? null : FIRST[n % FIRST.length],
      last_name: n % 11 === 0 ? null : LAST[n % LAST.length],
      company_name: null,
      phone: n % 5 === 0 ? null : `0171${String(n).padStart(7, "0")}`,
      has_account: n % 3 !== 0,
      created_at: new Date(now - (n * 3 + 40) * DAY).toISOString(),
      addresses: [],
    });
  }
  return list;
}

const RAHIM_ORDERS = Array.from({ length: 23 }, (_, i) => ({
  id: `order_01JG3Z8Q4W5E6R7T8Y9W0V${String(i + 1).padStart(4, "0")}`,
  display_id: 20140 + i,
  status: i === 1 || i === 5 ? "canceled" : i === 0 ? "pending" : "completed",
  payment_status: i === 0 ? "authorized" : i === 1 || i === 5 ? "canceled" : "captured",
  paid_too_much: i === 2 ? 920 : 0,
  fulfillment_status: i === 0 ? "not_fulfilled" : i === 1 || i === 5 ? "canceled" : "delivered",
  total: 68500 - i * 1000,
  currency_code: "bdt",
  created_at: new Date(Date.now() - (i + 1) * 5 * DAY).toISOString(),
})).sort((a, b) => b.created_at.localeCompare(a.created_at));

function customerFields(c, fields) {
  const wanted = (fields ?? "").split(",").filter(Boolean);
  if (!wanted.length) {
    const rest = { ...c };
    delete rest.addresses;
    return rest;
  }
  const out = {};
  for (const f of wanted) {
    if (f === "*addresses") out.addresses = c.addresses;
    else if (f in c) out[f] = c[f];
  }
  return out;
}

// POST /admin/customers/:id/email-recovery (issue 2000), as the real route: Owner only, an account
// without an email, an address no other customer has. "limit@example.com" answers as a used-up limit.
function emailRecoveryRoute(req, url, res) {
  const m = url.pathname.match(/^\/admin\/customers\/(cus_\w+)\/email-recovery$/);
  if (req.method !== "POST" || !m) return false;
  if (me.role !== "owner") return (refused(res, ["owner"]), true);
  const c = customers.find((x) => x.id === m[1] && x.has_account);
  const email = String(bodies.get(url.pathname)?.new_email ?? "").toLowerCase();
  const no = (code) => send(res, 409, { type: "not_allowed", code, message: "internal words" });
  if (!c) send(res, 404, { type: "not_found", message: "internal words" });
  else if (c.email) no("has_email");
  else if (customers.some((x) => x.email === email)) no("email_in_use");
  else if (email === "limit@example.com") send(res, 429, { type: "too_many_requests" });
  else send(res, 200, { ok: true });
  return true;
}

function customersRoute(req, url, res) {
  if (emailRecoveryRoute(req, url, res)) return true;
  if (req.method !== "GET") return false;
  const q = url.searchParams;
  if (url.pathname === "/admin/customers") {
    if (!can("customers.view")) return (refused(res, ["customers.view"]), true);
    const limit = Number(q.get("limit") ?? 50);
    const offset = Number(q.get("offset") ?? 0);
    // As the guard (lib/rbac/guard.ts): without customers.export, 50 a page and 200 rows deep.
    if (!can("customers.export") && (limit > 50 || offset + limit > 200)) {
      return (refused(res, ["customers.export"]), true);
    }
    const text = (q.get("q") ?? "").toLowerCase();
    const kind = q.get("has_account");
    const since = q.get("created_at[$gte]");
    const found = customers
      .filter(
        (c) =>
          !text ||
          [c.first_name, c.last_name, c.company_name, c.email, c.phone].some((v) =>
            (v ?? "").toLowerCase().includes(text),
          ),
      )
      .filter((c) => kind === null || String(c.has_account) === kind)
      .filter((c) => !since || c.created_at >= since)
      .sort((a, b) => b.created_at.localeCompare(a.created_at));
    send(res, 200, {
      customers: found.slice(offset, offset + limit).map((c) => customerFields(c, q.get("fields"))),
      count: found.length,
      offset,
      limit,
    });
    return true;
  }
  const one = url.pathname.match(/^\/admin\/customers\/(cus_\w+)(\/summary)?$/);
  if (one) {
    if (!can("customers.view")) return (refused(res, ["customers.view"]), true);
    const c = customers.find((x) => x.id === one[1]);
    if (!c) return (send(res, 404, { type: "not_found", message: "Customer not found" }), true);
    if (!one[2]) return (send(res, 200, { customer: customerFields(c, q.get("fields")) }), true);
    const mine = c.id === RAHIM ? RAHIM_ORDERS : [];
    const live = mine.filter((o) => o.status !== "canceled");
    const spent = live.reduce((sum, o) => sum + o.total, 0);
    send(res, 200, {
      summary: {
        customer_id: c.id,
        reviews_count: c.id === RAHIM ? 2 : 0,
        wishlist_count: c.id === RAHIM ? 3 : 0,
        orders: can("orders.view")
          ? {
              count: mine.length,
              cancelled_count: mine.length - live.length,
              last_order_at: mine[0]?.created_at ?? null,
              returns_count: c.id === RAHIM ? 2 : 0,
              total_spent: spent,
              paid_total: spent - (live[0]?.total ?? 0),
              average_order_value: live.length ? Math.round(spent / live.length) : null,
              currency_code: "bdt",
            }
          : null,
        demand: can("demand.view")
          ? {
              open_quotations: c.id === RAHIM ? 1 : 0,
              open_leads: 0,
              active_alerts: c.id === RAHIM ? 1 : 0,
              deletion_requested_at: null,
            }
          : null,
      },
    });
    return true;
  }
  if (url.pathname === "/admin/orders") {
    if (!can("orders.view")) return (refused(res, ["orders.view"]), true);
    const mine = q.get("customer_id") === RAHIM ? RAHIM_ORDERS : [];
    const limit = Number(q.get("limit") ?? 50);
    send(res, 200, { orders: mine.slice(0, limit), count: mine.length, offset: 0, limit });
    return true;
  }
  if (url.pathname === "/admin/quotations") {
    if (!can("demand.view")) return (refused(res, ["demand.view"]), true);
    const mine =
      q.get("customer_id") === RAHIM
        ? [
            {
              id: "quo_01",
              number: "Q-2027-0012",
              title: "4-camera package, Mirpur office",
              source: "staff",
              status: "quoted",
              total: 48500,
              currency_code: "bdt",
              quoted_at: new Date(Date.now() - 3 * DAY).toISOString(),
              expires_at: new Date(Date.now() + 4 * DAY).toISOString(),
              customer_id: RAHIM,
            },
          ]
        : [];
    send(res, 200, { quotations: mine, count: mine.length, limit: 10, offset: 0 });
    return true;
  }
  // A customer's history; an order's and a product's are answered with their screens.
  if (url.pathname === "/admin/audit" && q.get("entity_id")?.startsWith("cus_")) {
    if (!can("audit.view")) return (refused(res, ["audit.view"]), true);
    const mine =
      q.get("entity_id") === RAHIM
        ? [
            {
              id: "audit_02",
              action: "customers.addresses",
              entity_type: "customers",
              entity_id: RAHIM,
              actor_email: "manager@example.com",
              created_at: new Date(Date.now() - DAY).toISOString(),
            },
            {
              id: "audit_01",
              action: "customer.password_changed",
              entity_type: "customer",
              entity_id: RAHIM,
              actor_email: null,
              created_at: new Date(Date.now() - 2 * DAY).toISOString(),
            },
          ]
        : [];
    send(res, 200, { entries: mine, count: mine.length, limit: 20, offset: 0 });
    return true;
  }
  return false;
}

// --- Returns board (issues 437, 440): Medusa's GET /admin/returns, our GET
// /admin/orders/:id/return-notices (lib/order-return.ts returnState, lib/replacement-return.ts),
// GET /admin/orders by id, and the steps: decline, accept, cancel, receive (begin, good and
// damaged pieces, confirm, drop), notice, not-coming and not-charged, as the server refuses them.
// Reading: orders.view; writing: refunds.create.
const returnId = (n) => `return_01JG3Z8Q4W5E6R7T8Y9W0VR${String(n).padStart(3, "0")}`;
// Medusa's line ids are `ordli_` and a ULID: the board's pass-through checks that (issue 437).
const lineId = (i, k) =>
  `ordli_01JG3Z8Q4W5E6R7T8Y9W0V${String(i).padStart(2, "0")}${String(k).padStart(2, "0")}`;
const RETURN_REASONS = { faulty: "Faulty on arrival", wrong: "Wrong item sent" };
function freshReturns() {
  const ago = (hours) => new Date(QUEUE_NOW - hours * 3_600_000).toISOString();
  const row = (n, i, extra) => ({
    id: returnId(n),
    display_id: 400 + n,
    order_id: orderId(i),
    index: i,
    created_at: ago(extra.hours),
    received_at: null,
    exchange_id: null,
    claim_id: null,
    by_customer: true,
    deleted: false,
    canceled: false,
    message: null,
    finished: false,
    reason: "faulty",
    note: null,
    quantity: 1,
    got: 0,
    damaged: 0,
    receiving: null,
    owed: 0,
    not_coming: null,
    not_charged: 0,
    ...extra,
  });
  return [
    // Order 1095 (index 5): the customer asked 2 hours ago.
    row(12, 5, { status: "open", hours: 2, note: "It does not power on." }),
    // Order 1094: accepted, the 2 products are on their way back.
    row(11, 6, { status: "requested", hours: 26, reason: "wrong", quantity: 2 }),
    // Order 1086: received, not finished.
    row(9, 14, { status: "received", hours: 30, received_at: ago(5), got: 1 }),
    // Order 1085: received and finished.
    row(8, 15, { status: "received", hours: 80, received_at: ago(50), got: 1, finished: true }),
    // Order 1077: an exchange; the 2 old products have not arrived, ৳1,200 owed if they never do.
    row(7, 23, {
      quantity: 2,
      status: "requested",
      hours: 96,
      exchange_id: "exchange_1",
      by_customer: false,
      owed: 1200,
    }),
    // Order 1076: staff are still putting a return together: not on the board.
    row(6, 24, { status: "open", hours: 3, by_customer: false }),
  ];
}
let returnsFake = freshReturns();
const resetReturns = () => (returnsFake = freshReturns());

function returnStateOf(r) {
  if (r.exchange_id || r.claim_id) return null;
  if (r.deleted) return r.by_customer ? "declined" : null;
  if (r.canceled) return r.by_customer ? "closed" : null;
  if (r.status === "requested") return "accepted";
  if (r.status === "received" || r.status === "partially_received") {
    return r.finished ? "finished" : "received";
  }
  return r.status === "open" && r.by_customer ? "asked" : null;
}

/** A replacement's state (lib/replacement-return.ts), or null when it has none to show. */
function replacementStateOf(r) {
  if (!(r.exchange_id || r.claim_id)) return null;
  if (r.canceled) return r.not_coming && r.not_charged > 0 ? "closed" : null;
  if (r.status === "requested") return "waiting";
  if (r.status === "partially_received") return r.finished ? "part_finished" : "part";
  return null;
}

function returnsRoute(req, url, body) {
  const q = url.searchParams;
  const notAllowed = [403, { type: "not_allowed", message: "Not allowed" }];
  if (req.method === "GET" && url.pathname === "/admin/returns") {
    if (!can("orders.view")) return notAllowed;
    const statuses = q.getAll("status");
    const statusOf = (r) => (r.canceled ? "canceled" : r.status);
    const rows = returnsFake.filter(
      (r) => !r.deleted && (!statuses.length || statuses.includes(statusOf(r))),
    );
    const limit = Number(q.get("limit") ?? 20);
    return [
      200,
      {
        returns: rows
          .sort((a, b) => b.created_at.localeCompare(a.created_at))
          .slice(0, limit)
          .map((r) => ({
            id: r.id,
            display_id: r.display_id,
            order_id: r.order_id,
            status: statusOf(r),
            created_at: r.created_at,
            received_at: r.received_at,
            exchange_id: r.exchange_id,
            claim_id: r.claim_id,
            items: [
              {
                item_id: lineId(r.index, 0),
                quantity: r.quantity,
                received_quantity: r.got,
                damaged_quantity: r.damaged,
                note: r.note,
                reason: { label: RETURN_REASONS[r.reason] },
              },
            ],
          })),
        count: rows.length,
        offset: 0,
        limit,
      },
    ];
  }
  const notices = url.pathname.match(/^\/admin\/orders\/(order_\w+)\/return-notices$/);
  if (req.method === "GET" && notices) {
    if (!can("orders.view")) return notAllowed;
    const mine = returnsFake.filter((r) => r.order_id === notices[1]);
    return [
      200,
      {
        returns: mine.flatMap((r) => {
          const state = returnStateOf(r);
          return state
            ? [
                {
                  id: r.id,
                  state,
                  begun_at: r.created_at,
                  message: r.message,
                  by_customer: r.by_customer,
                  partly_received: r.status === "partially_received",
                  shown: true,
                },
              ]
            : [];
        }),
        replacements: mine.flatMap((r) => {
          const state = replacementStateOf(r);
          return state
            ? [
                {
                  id: r.id,
                  kind: r.exchange_id ? "exchange" : "claim",
                  state,
                  owed: state === "waiting" ? r.owed : 0,
                  sent_back: false,
                  reason: r.not_coming,
                  not_charged: state === "closed" ? r.not_charged : 0,
                },
              ]
            : [];
        }),
      },
    ];
  }
  if (req.method === "GET" && url.pathname === "/admin/orders" && q.has("id")) {
    if (!can("orders.view")) return notAllowed;
    const ids = q.getAll("id");
    return [
      200,
      {
        orders: ORDERS_LIST.filter((o) => ids.includes(o.id)).map((o) => {
          const d = detailOf(o);
          const i = ORDERS_LIST.indexOf(o);
          return {
            id: d.id,
            display_id: d.display_id,
            shipping_address: {
              first_name: d.shipping_address.first_name,
              last_name: d.shipping_address.last_name,
              phone: d.shipping_address.phone,
            },
            items: d.items.map((it, k) => ({
              id: lineId(i, k),
              title: it.title,
              product_title: it.title,
            })),
          };
        }),
        count: ids.length,
        offset: 0,
        limit: ids.length,
      },
    ];
  }
  const write = url.pathname.match(
    /^\/admin\/returns\/(return_\w+)\/(request|cancel|notice|receive|receive-items|dismiss-items|receive\/confirm|not-coming|not-charged)$/,
  );
  if (!write || (req.method !== "POST" && req.method !== "DELETE")) return null;
  if (!can("refunds.create")) return notAllowed;
  const r = returnsFake.find((x) => x.id === write[1]);
  if (!r) return [404, { type: "not_found", message: "Return not found" }];
  const state = returnStateOf(r);
  const repl = replacementStateOf(r);
  const refusedStep = [400, { type: "not_allowed", message: "Not allowed" }];
  const changed = [409, { type: "not_allowed", code: "changed", message: "Changed" }];
  const step = `${req.method} ${write[2]}`;
  const left = r.quantity - r.got - r.damaged - (r.receiving?.good ?? 0) - (r.receiving?.bad ?? 0);
  const counted = (list) =>
    Array.isArray(list?.items) &&
    list.items.every((it) => it.id === lineId(r.index, 0) && it.quantity >= 1) &&
    list.items.reduce((t, it) => t + it.quantity, 0);
  switch (step) {
    case "DELETE request":
      if (state !== "asked") return refusedStep;
      r.deleted = true;
      return [200, { id: r.id, object: "return", deleted: true }];
    case "POST request":
      if (state !== "asked") return refusedStep;
      r.status = "requested";
      return [200, { return: { id: r.id } }];
    case "POST cancel":
      if (state !== "accepted") return refusedStep;
      r.canceled = true;
      return [200, { return: { id: r.id } }];
    case "POST receive": {
      const open = ["accepted", "received"].includes(state) || ["waiting", "part"].includes(repl);
      if (!open || r.receiving || left <= 0) return refusedStep;
      r.receiving = { good: 0, bad: 0 };
      return [200, { return: { id: r.id } }];
    }
    case "DELETE receive":
      if (!r.receiving) return refusedStep;
      r.receiving = null;
      return [200, { id: r.id, deleted: true }];
    case "POST receive-items":
    case "POST dismiss-items": {
      const n = counted(body);
      if (!r.receiving || !n || n > left) return refusedStep;
      r.receiving[write[2] === "receive-items" ? "good" : "bad"] += n;
      return [200, { return: { id: r.id } }];
    }
    case "POST receive/confirm": {
      if (!r.receiving) return refusedStep;
      r.got += r.receiving.good;
      r.damaged += r.receiving.bad;
      r.receiving = null;
      const all = r.got + r.damaged >= r.quantity;
      r.status = all ? "received" : "partially_received";
      if (all) r.received_at = new Date().toISOString();
      return [200, { return: { id: r.id } }];
    }
    case "POST notice":
      if ("message" in body) {
        if (state !== "declined" && state !== "closed") return refusedStep;
        r.message = body.message;
      }
      if ("finished" in body) {
        const own = state === "received" || state === "finished";
        const part = repl === "part" || repl === "part_finished";
        if (!own && !part) return refusedStep;
        if (part && body.finished && !body.reason) return refusedStep;
        r.finished = body.finished;
      }
      return [
        200,
        { return_notice: { return_id: r.id, message: r.message, finished: r.finished } },
      ];
    case "POST not-coming":
      if (repl !== "waiting" || body.owed !== r.owed) return changed;
      r.canceled = true;
      r.not_coming = body.reason;
      r.not_charged = body.reason === "customer_keeps" ? r.owed : 0;
      return [200, { closed: true }];
    case "POST not-charged":
      if (repl !== "closed" || body.amount !== r.not_charged) return changed;
      r.not_charged = 0;
      return [200, { taken_off: body.amount }];
  }
  return null;
}

// --- Settings → Staff (issue 286 moved): the old admin's staff routes, with their rights and
// rules as the real ones (api/admin/staff, users/:id/role|disable|enable, staff/invites). Made-up
// people only. Each change is pushed to `staffWrites` (GET /fake/staff), as the audit log would
// get it; /log/reset puts everything back.
const SID = (n) => `user_01JG3Z8Q4W5E6R7T8Y9W0V${String(n).padStart(4, "0")}`;
const IID = (n) => `invite_01JG3Z8Q4W5E6R7T8Y9W0V${String(n).padStart(4, "0")}`;
const STAFF_ROLES_FAKE = [
  ["owner", "Owner"],
  ["manager", "Manager"],
  ["order_manager", "Order manager"],
  ["sales_showroom", "Sales / Showroom"],
  ["warehouse_stock", "Warehouse / Stock"],
  ["developer", "Developer / our support"],
].map(([key, en]) => ({
  key,
  name: { en, bn: en },
  description: { en, bn: en },
  permissions: [],
  is_default: true,
  base_role_key: null,
  mfa_required: false,
}));
const LIMITED = ["sales_showroom", "warehouse_stock"];
const freshStaff = () => ({
  users: [
    {
      id: SID(1),
      email: "owner@example.com",
      first_name: "Nadia",
      last_name: "Karim",
      role: "owner",
      location_id: null,
      disabled: false,
    },
    {
      id: SID(2),
      email: "manager@example.com",
      first_name: "Rafi",
      last_name: null,
      role: "manager",
      location_id: null,
      disabled: false,
    },
    {
      id: SID(3),
      email: "sales@example.com",
      first_name: null,
      last_name: null,
      role: "sales_showroom",
      location_id: LOCATIONS[1].id,
      disabled: false,
    },
    {
      id: SID(4),
      email: "left@example.com",
      first_name: "Old",
      last_name: "Hand",
      role: "order_manager",
      location_id: null,
      disabled: true,
    },
    {
      id: SID(5),
      email: "dev@example.com",
      first_name: null,
      last_name: null,
      role: "developer",
      location_id: null,
      disabled: true,
    },
  ],
  invites: [
    {
      id: IID(1),
      email: "new.sales@example.com",
      accepted: false,
      expires_at: new Date(Date.now() + 5 * 864e5).toISOString(),
      role: "sales_showroom",
      token: "fake-invite-sales",
    },
    {
      id: IID(2),
      email: "new.manager@example.com",
      accepted: false,
      expires_at: new Date(Date.now() + 6 * 864e5).toISOString(),
      role: "manager",
      token: "fake-invite-manager",
    },
  ],
  made: 2,
});
let staffState = freshStaff();
const staffWrites = [];

function staffRoute(req, url, body, res) {
  const p = url.pathname;
  const manage = can("staff.manage");
  const mayList = manage || can("staff.invite_limited");
  const ok = (data, status = 200) => (send(res, status, data), true);
  const no = (status, message) =>
    ok({ type: status === 403 ? "not_allowed" : "invalid_data", message }, status);
  const write = (entry) => staffWrites.push(entry);
  if (req.method === "GET" && url.pathname === "/fake/staff") return ok(staffWrites);
  if (!/^\/admin\/(staff|roles|invites|users\/user_|stock-locations)/.test(p)) return false;
  if (req.method === "GET" && p === "/admin/stock-locations") {
    if (!can("stock.view")) return (refused(res, ["stock.view"]), true);
    return ok({ stock_locations: LOCATIONS.map(({ id, name }) => ({ id, name })) });
  }
  if (!mayList) return (refused(res, ["staff.manage"]), true);
  const { users, invites } = staffState;
  if (req.method === "GET" && p === "/admin/staff") {
    return ok({
      staff: users.map((u) => ({
        ...u,
        locked:
          manage && u.id === SID(3)
            ? { locked_until: new Date(Date.now() + 9e5).toISOString(), everywhere: true }
            : null,
        mfa: manage ? u.role === "owner" : false,
        created_at: "2026-12-01T00:00:00.000Z",
      })),
    });
  }
  if (req.method === "GET" && p === "/admin/roles") return ok({ roles: STAFF_ROLES_FAKE });
  const waiting = invites.filter((i) => !i.accepted);
  const mayLink = (i) => manage || LIMITED.includes(i.role);
  if (req.method === "GET" && p === "/admin/invites") {
    return ok({
      // As hideInviteToken: no token; the role is kept on our side, not in Medusa's invite.
      invites: invites.map((i) => ({
        id: i.id,
        email: i.email,
        accepted: i.accepted,
        expires_at: i.expires_at,
      })),
      count: invites.length,
    });
  }
  if (req.method === "GET" && p === "/admin/staff/invites") {
    return ok({
      roles: Object.fromEntries(waiting.map((i) => [i.id, i.role])),
      email_ready: false,
      link_ids: waiting.filter(mayLink).map((i) => i.id),
    });
  }
  if (req.method === "POST" && p === "/admin/staff/invites") {
    const keys = Object.keys(body).sort().join();
    if (!["email,role", "email,location_id,role"].includes(keys)) return no(400, "internal words");
    if (body.role === "owner") return no(403, "internal words");
    if (!manage && !LIMITED.includes(body.role)) return no(403, "internal words");
    if (!STAFF_ROLES_FAKE.some((r) => r.key === body.role)) return no(400, "internal words");
    const scoped = LIMITED.includes(body.role);
    if (scoped !== !!body.location_id) return no(400, "internal words");
    if (body.location_id && !LOCATIONS.some((l) => l.id === body.location_id))
      return no(400, "internal words");
    staffState.made += 1;
    const invite = {
      id: IID(staffState.made),
      email: body.email,
      accepted: false,
      expires_at: new Date(Date.now() + 7 * 864e5).toISOString(),
      role: body.role,
      token: `fake-invite-made-${staffState.made}`,
    };
    invites.push(invite);
    write(
      `staff.invite ${body.email} ${body.role}${body.location_id ? ` ${body.location_id}` : ""}`,
    );
    return ok({ invite: { id: invite.id, email: invite.email } }, 201);
  }
  const link = p.match(/^\/admin\/staff\/invites\/(invite_\w+)\/link$/);
  if (req.method === "POST" && link) {
    const i = waiting.find((x) => x.id === link[1]);
    if (!i) return no(404, "internal words");
    if (!mayLink(i)) return no(403, "internal words");
    write(`staff.invite_link ${i.id}`);
    return ok({ token: i.token });
  }
  const one = p.match(/^\/admin\/invites\/(invite_\w+)(\/resend)?$/);
  if (one && ((req.method === "POST" && one[2]) || (req.method === "DELETE" && !one[2]))) {
    const i = waiting.find((x) => x.id === one[1]);
    if (!i) return no(404, "internal words");
    if (one[2]) write(`invite.resend ${i.id}`);
    else {
      staffState.invites = invites.filter((x) => x !== i);
      write(`invite.delete ${i.id}`);
    }
    return ok(one[2] ? { invite: { id: i.id } } : { id: i.id, deleted: true });
  }
  const user = p.match(/^\/admin\/users\/(user_\w+)\/(role|disable|enable)$/);
  if (req.method === "POST" && user) {
    const u = users.find((x) => x.id === user[1]);
    if (!u) return no(404, "internal words");
    const owners = users.filter((x) => x.role === "owner" && !x.disabled);
    const lastOwner = u.role === "owner" && !u.disabled && owners.length === 1;
    if (user[2] === "role") {
      if (
        !manage &&
        (!LIMITED.includes(body.role) || !(u.role === null || LIMITED.includes(u.role)))
      )
        return no(403, "internal words");
      if (!STAFF_ROLES_FAKE.some((r) => r.key === body.role)) return no(400, "internal words");
      if (lastOwner && body.role !== "owner") return no(400, "internal words");
      const scoped = LIMITED.includes(body.role);
      if (scoped && !body.location_id) return no(400, "internal words");
      if (!scoped && body.location_id) return no(400, "internal words");
      u.role = body.role;
      u.location_id = body.location_id ?? null;
      write(`staff.role ${u.id} ${u.role}${u.location_id ? ` ${u.location_id}` : ""}`);
      return ok({ user_role: { user_id: u.id, role: u.role } });
    }
    if (!manage) return (refused(res, ["staff.manage"]), true);
    const off = user[2] === "disable";
    const actor = JSON.parse(
      Buffer.from((req.headers.authorization ?? "").split(".")[1] ?? "", "base64url").toString() ||
        "{}",
    ).actor_id;
    if (off && u.id === actor) return no(400, "internal words");
    if (off && lastOwner) return no(400, "internal words");
    u.disabled = off;
    write(`staff.${off ? "disable" : "enable"} ${u.id}`);
    return ok({ user_id: u.id, disabled: off });
  }
  return false;
}
