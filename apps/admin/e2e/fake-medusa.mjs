import { createHash } from "node:crypto";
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
    variants: [{ id: VARIANT_ID, title: "Default", sku: "DC-4MP-01" }],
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
  const known = ["amount", "remove_region", "call_for_price", "card_amount"];
  if (Object.keys(body).some((k) => !known.includes(k))) return bad("Unrecognized fields");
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
  if (url.pathname === "/admin/audit" && q.has("entity_id")) return undefined;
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
    attrValues = freshValues();
    doorProduct = false;
    uploads = 0;
    gaps = { no_price: false, no_category: false, stock_not_counted: false };
    slowMs = 0;
    slowListMs = 0;
    made = new Map(); // Add a new product (issue 2318)
    resetPrices();
    quantity = freshQuantity();
    pricesOn = false;
    priceCatalogue = freshPriceCatalogue();
    customers = freshCustomers();
    for (const p of products) p.status = STATUSES.get(p.id);
    BRANDS.length = SEEDED.brands;
    CATEGORIES.length = SEEDED.categories;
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
    const slow = JSON.parse(raw);
    slowMs = slow.ms ?? 0;
    slowListMs = slow.listMs ?? 0;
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
  const priced = priceTableRoute(req, url, body);
  if (priced) return send(res, priced[0], priced[1]);
  const orderAnswer = ordersRoute(req, url); // Orders (issue 2360)
  if (orderAnswer) return send(res, ...orderAnswer);
  const madeAnswer = newProductRoute(req, url, body); // Add a new product (issue 2318)
  if (madeAnswer) return send(res, ...madeAnswer);
  if (pricesRoute(req, url, body, res)) return;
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
  const other = url.pathname.match(/^\/admin\/products\/([\w-]+)$/);
  // A product id the fake does not hold, as Medusa: not found.
  if (other && other[1].endsWith("404")) return send(res, 404, { message: "not found" });
  if (other && req.method === "GET") return send(res, 200, { product: { id: other[1] } });
  if (other && req.method === "POST") {
    return send(res, 200, { product: { id: other[1], title: body.title } });
  }

  send(res, 404, { message: "not found" });
});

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

// --- Quantity prices of the product screen (issue 2366) ---
// GET/POST /admin/variants/:id/quantity-prices as the real route (issue 905): `enabled` is the
// shop's flag, tiers are checked as assertSaneTiers against the variant's own shop price.
// `/fake/quantity-prices {enabled?, variant?, tiers?}` sets them (someone else changes them).
let quantity = freshQuantity();
function freshQuantity() {
  return {
    enabled: true,
    delayMs: 0,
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
    if (typeof body.delayMs === "number") quantity.delayMs = body.delayMs;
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
    if (!quantity.enabled) {
      return (send(res, 400, { type: "not_allowed", message: "Bulk prices are off." }), true);
    }
    const sorted = [...(body.tiers ?? [])].sort((x, y) => x.min_quantity - y.min_quantity);
    const bad = saneTiers(sorted, prices.get(id).shop);
    if (bad) return (send(res, 400, { type: "invalid_data", message: bad }), true);
    quantity.tiers.set(id, sorted);
    const answer = quantityView(id);
    setTimeout(() => send(res, 200, answer), quantity.delayMs);
    return true;
  }
  return false;
}

// --- Product content (issue 2371): POST /admin/products/:id/content ---
// Only the keys sent change; "" clears one. The warranty terms need `catalogue.edit`.
const CONTENT_MAX = { title_bn: 200, description_bn: 10000, summary_bn: 600 };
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
    if (key in CONTENT_MAX && [...text].length > CONTENT_MAX[key]) {
      return [400, { type: "invalid_data", message: `${key}: too long` }];
    }
    if (text) meta[key] = text;
    else delete meta[key];
  }
  product.metadata = meta;
  touch();
  return [200, { content: body }];
}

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
    metadata: {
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
    },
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
        orders: rows.slice(offset, offset + limit).map(publicRow),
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

function customersRoute(req, url, res) {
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
  if (url.pathname === "/admin/audit") {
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
