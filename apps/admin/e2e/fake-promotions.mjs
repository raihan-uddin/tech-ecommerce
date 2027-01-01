// Promotions (issue 2391) for e2e/fake-medusa.mjs: sale price lists (campaigns, flash deals),
// the campaign preview and fill (apps/backend/src/lib/price-campaign.ts), and coupons (Medusa
// promotions, Owner only). Rights as the real route table: price lists prices.view / .edit, the
// below-margin reason and every promotion route Owner only.

import { createHash } from "node:crypto";

const HOUR = 3_600_000;
const iso = (h) => new Date(Date.now() + h * HOUR).toISOString();
/** Ids the admin's pass-through takes: a prefix and 26 ULID characters. */
const ulid = (prefix, n) => `${prefix}_01JG3Z8Q4W5E6R7T8Y9W0V${String(n).padStart(4, "0")}`;

/** Cost prices of the catalogue's products; the minimum margin is 8%. */
const COST = {
  prod_01JG3Z8Q4W5E6R7T8Y9W0V1A2B: 100_000, // Acme Dome 4MP, 1,18,500: 10% off is below 8%
  prod_01JG3Z8Q4W5E6R7T8Y9W0V1A2C: 20_000, // Acme Bullet range, 32,900
};
const MIN_MARGIN = 8;

let lists = [];
let promotions = [];
let campaigns = [];
let made = 0;
/** Writes in the order they came ("POST /admin/price-lists/…/campaign"), for the e2e. */
let writes = [];
/** `/fake/promotions {failFill: true}`: the next campaign fills answer 500. */
let failFill = false;
/** `/fake/promotions {failPreview: true}`: previews answer 500 until set back. */
let failPreview = false;
/** `/fake/promotions {capWarning: true}`: fills answer the sold-out check's warning. */
let capWarning = false;
/** A list's version, as Medusa's `updated_at`: every change gives a new one. */
let version = 0;

export function setPromotionsFake(body) {
  if ("failFill" in body) failFill = !!body.failFill;
  if ("failPreview" in body) failPreview = !!body.failPreview;
  if ("capWarning" in body) capWarning = !!body.capWarning;
}

export function resetPromotions() {
  made = 0;
  writes = [];
  failFill = false;
  failPreview = false;
  capWarning = false;
  version = 0;
  lists = [
    {
      id: ulid("plist", 1),
      title: "Eid camera sale",
      type: "sale",
      status: "active",
      starts_at: iso(-24),
      ends_at: iso(24 * 5),
      metadata: {
        price_campaign: {
          brand_ids: ["brand_01JG3Z8Q4W5E6R7T8Y9W0V1B01"],
          category_ids: [],
          product_ids: [],
          type: "percentage",
          value: 5,
          include_below_margin: false,
        },
      },
      price_list_rules: [],
      products: ["prod_01JG3Z8Q4W5E6R7T8Y9W0V1A2B", "prod_01JG3Z8Q4W5E6R7T8Y9W0V1A2C"],
    },
    {
      id: ulid("plist", 2),
      title: "Midnight flash",
      type: "sale",
      status: "active",
      starts_at: iso(-2),
      ends_at: iso(3),
      metadata: {
        flash_deal: true,
        flash_quantities: { prod_01JG3Z8Q4W5E6R7T8Y9W0V1A2C: 50 },
        price_campaign: {
          brand_ids: [],
          category_ids: [],
          product_ids: ["prod_01JG3Z8Q4W5E6R7T8Y9W0V1A2C"],
          type: "amount",
          value: 2000,
        },
      },
      price_list_rules: [],
      products: ["prod_01JG3Z8Q4W5E6R7T8Y9W0V1A2C"],
      claimed: { prod_01JG3Z8Q4W5E6R7T8Y9W0V1A2C: 38 },
    },
    {
      id: ulid("plist", 3),
      title: "Victory Day deal",
      type: "sale",
      status: "active",
      starts_at: iso(24 * 10),
      ends_at: iso(24 * 11),
      metadata: { flash_deal: true },
      price_list_rules: [],
      products: [],
    },
    {
      id: ulid("plist", 4),
      title: "Winter sale (old admin)",
      type: "sale",
      status: "draft",
      starts_at: null,
      ends_at: iso(-24),
      metadata: null,
      price_list_rules: [],
      products: [],
    },
    // Never listed: the shop's bulk prices, and a customer group's prices.
    {
      id: ulid("plist", 5),
      title: "Bulk pricing",
      type: "sale",
      status: "active",
      metadata: { bulk_pricing: true },
      price_list_rules: [],
      products: [],
    },
    {
      id: ulid("plist", 6),
      title: "Dealers",
      type: "override",
      status: "active",
      metadata: null,
      // As Medusa answers it: `rules`, not `price_list_rules`.
      rules: { "customer.groups.id": ["cg_1"] },
      products: [],
    },
  ];
  campaigns = [
    { id: ulid("procamp", 1), name: "WELCOME10", starts_at: iso(-48), ends_at: iso(24 * 30) },
  ];
  promotions = [
    {
      id: ulid("promo", 1),
      code: "WELCOME10",
      type: "standard",
      status: "active",
      is_automatic: false,
      application_method: { type: "percentage", target_type: "order", value: 10 },
      rules: [],
      campaign: campaigns[0],
      metadata: { show_on_offers: true },
    },
    {
      id: ulid("promo", 2),
      code: "EID300",
      type: "standard",
      status: "draft",
      is_automatic: false,
      application_method: { type: "fixed", target_type: "order", value: 300 },
      rules: [
        {
          id: "prule_1",
          attribute: "original_item_total",
          operator: "gte",
          values: [{ value: "2000" }],
        },
      ],
      campaign: null,
      metadata: {},
    },
    {
      id: ulid("promo", 3),
      code: "FREESHIP",
      type: "standard",
      status: "active",
      is_automatic: true,
      application_method: { type: "percentage", target_type: "shipping_methods", value: 100 },
      rules: [],
      campaign: null,
      metadata: {},
    },
  ];
}
resetPromotions();

const touch = (list) => {
  list.updated_at = new Date(Date.UTC(2027, 0, 1) + ++version * 1000).toISOString();
};

const view = (list, seesCost = true) => {
  const { products, claimed, ...raw } = list;
  void products;
  void claimed;
  const rest = { updated_at: "2026-12-01T00:00:00.000Z", ...raw };
  if (seesCost || !rest.metadata?.price_campaign) return rest;
  // As the API: campaign settings only for roles that can use campaigns.
  const { price_campaign, ...metadata } = rest.metadata;
  void price_campaign;
  return { ...rest, metadata };
};
const forbidden = [403, { type: "not_allowed", message: "Not allowed" }];
const notFound = [404, { type: "not_found", message: "not found" }];
const invalid = (message) => [400, { type: "invalid_data", message }];

/** The preview of a campaign over the fake catalogue (the real route's rules). */
function plan(scope, catalogue, includeBelow) {
  const filtered = scope.brand_ids.length + scope.category_ids.length > 0;
  const inScope = (p) =>
    scope.product_ids.includes(p.id) ||
    (filtered &&
      (!scope.brand_ids.length || scope.brand_ids.includes(p.brand_id)) &&
      (!scope.category_ids.length ||
        p.category_paths.some((path) =>
          path.split(".").some((c) => scope.category_ids.includes(c)),
        )));
  const lines = [];
  const skipped = [];
  let lowest = null;
  for (const p of catalogue.filter((x) => x.status === "published" && inScope(x))) {
    const price = p.price;
    const sale =
      price === null
        ? 0
        : scope.type === "percentage"
          ? Math.round((price * (100 - scope.value)) / 100)
          : price - scope.value;
    const cost = COST[p.id] ?? 0;
    const margin = cost && sale > 0 ? Math.round(((sale - cost) / sale) * 1000) / 10 : null;
    const reason = p.call_for_price
      ? "call_for_price"
      : price === null
        ? "no_price"
        : sale <= 0
          ? "too_big"
          : margin !== null && margin < MIN_MARGIN && !includeBelow
            ? "below_margin"
            : null;
    if (reason) skipped.push({ product_id: p.id, title: p.title, reason });
    else {
      lines.push({
        product_id: p.id,
        variant_id: `variant_${p.id.slice(5)}`,
        title: p.title,
        price,
        sale,
        no_cost: !cost,
      });
      if (margin !== null) lowest = Math.min(lowest ?? Infinity, margin);
    }
  }
  return { lines, skipped, lowest };
}

function answer({ lines, skipped, lowest }, seesCost) {
  const count = (r) => skipped.filter((s) => s.reason === r).length;
  return {
    products: new Set(lines.map((l) => l.product_id)).size,
    variants: lines.length,
    lines: lines.slice(0, 50).map((l) => ({
      product_id: l.product_id,
      variant_id: l.variant_id,
      title: l.title,
      price: l.price,
      sale: l.sale,
    })),
    lines_cut: lines.length > 50,
    skipped: {
      call_for_price: count("call_for_price"),
      no_price: count("no_price"),
      too_big: count("too_big"),
      sold_out: count("sold_out"),
      below_margin: count("below_margin"),
    },
    ...(seesCost && {
      below_margin_products: skipped
        .filter((s) => s.reason === "below_margin")
        .map(({ product_id, title }) => ({ product_id, title })),
      lowest_margin_pct: lowest,
      not_checked: lines.filter((l) => l.no_cost).length,
    }),
  };
}

function validScope(s) {
  if (
    !s ||
    !["percentage", "amount"].includes(s.type) ||
    !Number.isInteger(s.value) ||
    s.value < 1
  ) {
    return "discount";
  }
  if (s.type === "percentage" && s.value > 90) return "A percentage discount is at most 90%.";
  for (const k of ["brand_ids", "category_ids", "product_ids"]) s[k] ??= [];
  if (!s.brand_ids.length && !s.category_ids.length && !s.product_ids.length) {
    return "Choose at least one brand, category or product.";
  }
  return null;
}

function flashAnswer(list, catalogue) {
  const q = list.metadata?.flash_quantities ?? {};
  const title = (id) => catalogue.find((p) => p.id === id)?.title ?? id;
  return {
    flash_deal: {
      enabled: list.metadata?.flash_deal === true,
      showing: list.id === ulid("plist", 2) && list.status === "active",
      products: list.products.map((id) => ({
        id,
        title: title(id),
        quantity: q[id] ?? null,
        claimed: q[id] === undefined ? null : Math.min(list.claimed?.[id] ?? 0, q[id]),
        sold_out: false,
        cap_blocked: false,
      })),
    },
  };
}

/** Medusa takes each identifier once, also of a campaign that no coupon uses. */
const identifierTaken = ({ campaign_identifier: name }) =>
  campaigns.some((x) => x.campaign_identifier === name)
    ? invalid(`Promotion campaign with campaign_identifier: ${name}, already exists.`)
    : null;

/** A record's version, as apps/backend/src/lib/record-version.ts: of what it holds now. */
const versionOf = (record) =>
  createHash("sha256").update(JSON.stringify(record)).digest("hex").slice(0, 32);
const changed = (what) => [409, { type: "conflict", code: `${what}_changed`, message: "changed" }];

/**
 * Answers a promotions request, and for one coupon or price list its version: a write from another
 * version than the one there is now is refused. A list's version only for roles with cost.view.
 */
export function promotionsRoute(req, url, body, who) {
  const [, id] = url.pathname.match(/^\/admin\/(?:promotions|campaigns)\/(\w+)/) ?? [];
  const coupon = () => id && promotions.find((x) => x.id === id || x.campaign?.id === id);
  const [, listId, sub] = url.pathname.match(/^\/admin\/price-lists\/(\w+)(\/.*)?$/) ?? [];
  const list = lists.find((l) => l.id === listId);
  const { expected_version: expected, ...rest } = body ?? {};
  const owner = who.me.role === "owner";
  const sees = (k) => owner || (who.me.permissions ?? []).includes(k);
  const version = () => {
    if (!list) return versionOf(coupon());
    const { updated_at, claimed, products, by_hand, ...fields } = list;
    void [updated_at, claimed];
    return `${versionOf(fields)}.${versionOf([products, by_hand, fields.metadata?.price_campaign])}`;
  };
  const mine = list ? sees("prices.view") && sees("cost.view") : coupon() && owner;
  if (!mine) return route(req, url, rest, who);
  if (expected && expected !== version()) return changed(list ? "price_list" : "promotion");
  const answered = route(req, url, rest, who);
  const versioned = answered[0] < 400 && (expected || (req.method === "GET" && !sub));
  return versioned ? [answered[0], { ...answered[1], version: version() }] : answered;
}

/**
 * Answers a promotions request as `[status, body]`, or null when it is not one. `me` is who is
 * signed in; `catalogue` the products list's products.
 */
function route(req, url, body, { me, catalogue }) {
  const owner = me.role === "owner";
  const can = (k) => owner || (me.permissions ?? []).includes(k);
  const path = url.pathname;
  if (req.method === "POST" && /^\/admin\/(price-lists|promotions|campaigns)/.test(path)) {
    writes.push(`POST ${path}`);
  }
  const m = path.match(/^\/admin\/price-lists(?:\/(plist_\w+))?(?:\/(flash-deal|campaign))?$/);
  if (m) {
    const [, id, sub] = m;
    if (!can(req.method === "GET" ? "prices.view" : "prices.edit")) return forbidden;
    if (!id) {
      if (req.method === "GET") {
        const seen = lists.map((l) => view(l, can("cost.view")));
        return [200, { price_lists: seen, count: lists.length }];
      }
      const list = {
        id: ulid("plist", 100 + ++made),
        type: body.type ?? "sale",
        status: body.status ?? "draft",
        title: body.title,
        description: body.description,
        starts_at: body.starts_at ?? null,
        ends_at: body.ends_at ?? null,
        metadata: null,
        price_list_rules: [],
        products: [],
      };
      if (!list.title || !list.description) return invalid("title");
      touch(list);
      lists.unshift(list);
      return [200, { price_list: view(list) }];
    }
    const list = lists.find((l) => l.id === id);
    if (!list) return notFound;
    if (!sub) {
      if (req.method === "POST") {
        // `by_hand`: prices changed in the old admin, for the e2e.
        for (const k of ["title", "description", "status", "starts_at", "ends_at", "by_hand"]) {
          if (k in body) list[k] = body[k];
        }
        touch(list);
      }
      return [200, { price_list: view(list, can("cost.view")) }];
    }
    if (sub === "flash-deal") {
      if (req.method === "POST") {
        if (body.flash_deal && !(list.starts_at && list.ends_at)) {
          return invalid("Give the price list a start and an end date first");
        }
        const meta = { ...(list.metadata ?? {}) };
        if ("flash_deal" in body) meta.flash_deal = body.flash_deal;
        if (body.quantities) {
          const q = { ...(meta.flash_quantities ?? {}) };
          for (const [pid, n] of Object.entries(body.quantities)) {
            if (n === null) delete q[pid];
            else q[pid] = n;
          }
          meta.flash_quantities = q;
        }
        list.metadata = meta;
        touch(list);
      }
      return [200, flashAnswer(list, catalogue)];
    }
    // POST …/campaign: prices.edit with cost.view; the below-margin reason Owner only.
    if (req.method !== "POST") return notFound;
    if (!can("cost.view")) return forbidden;
    if ("below_margin_reason" in body && !owner) return forbidden;
    if (failFill) {
      touch(list); // its undo moves the version too, as Medusa's does
      return [500, { message: "fill failed" }];
    }
    const meta = list.metadata ?? {};
    if (
      meta.bulk_pricing ||
      meta.single_sale ||
      Object.keys(list.rules ?? {}).length ||
      (!meta.price_campaign && list.products.length)
    ) {
      return invalid("This price list cannot be a campaign.");
    }
    const problem = validScope(body.campaign);
    if (problem) return invalid(problem);
    if (list.type !== "sale") return invalid("Only a Sale price list can be a campaign.");
    const p = plan(body.campaign, catalogue, !!body.below_margin_reason);
    if (!p.lines.length)
      return invalid("No product in this campaign can get the discount. Nothing was saved.");
    list.products = [...new Set(p.lines.map((l) => l.product_id))];
    list.metadata = {
      ...(list.metadata ?? {}),
      price_campaign: { ...body.campaign, include_below_margin: !!body.below_margin_reason },
    };
    touch(list);
    const warning = capWarning ? { warning: "Saved, but the sold-out check could not run." } : {};
    return [200, { campaign: answer(p, can("cost.view")), ...warning }];
  }
  if (path === "/admin/price-campaigns/preview" && req.method === "POST") {
    if (!can("prices.view") || !can("cost.view")) return forbidden;
    if (body.include_below_margin === true && !owner) return forbidden;
    if (failPreview) return [500, { message: "preview failed" }];
    const problem = validScope(body);
    if (problem) return invalid(problem);
    return [
      200,
      { campaign: answer(plan(body, catalogue, body.include_below_margin === true), true) },
    ];
  }

  const p = path.match(/^\/admin\/promotions(?:\/(promo_\w+))?(?:\/(rules\/batch|activate))?$/);
  const c = path.match(/^\/admin\/campaigns(?:\/(procamp_\w+))?$/);
  if (!p && !c) return null;
  if (!owner) return forbidden;
  if (c) {
    if (req.method === "GET" && c[1]) {
      const found = campaigns.find((x) => x.id === c[1]);
      if (!found) return notFound;
      const uses = promotions.filter((x) => x.campaign?.id === found.id).map((x) => ({ id: x.id }));
      return [200, { campaign: { ...found, promotions: uses } }];
    }
    if (req.method !== "POST") return notFound;
    if (!c[1]) {
      if (identifierTaken(body)) return identifierTaken(body);
      const made = { id: ulid("procamp", 100 + campaigns.length), ...body };
      campaigns.push(made);
      return [200, { campaign: made }];
    }
    const found = campaigns.find((x) => x.id === c[1]);
    if (!found) return notFound;
    Object.assign(found, body);
    return [200, { campaign: found }];
  }
  const [, id, sub] = p;
  if (!id) {
    if (req.method === "GET") return [200, { promotions, count: promotions.length }];
    if (promotions.some((x) => x.code === body.code)) {
      return invalid(`Promotion with code: ${body.code}, already exists.`);
    }
    if (body.campaign && identifierTaken(body.campaign)) return identifierTaken(body.campaign);
    if ("limit" in body || body.campaign?.budget) return invalid("no limits for now");
    const campaign = body.campaign
      ? { id: ulid("procamp", 100 + campaigns.length), ...body.campaign }
      : null;
    if (campaign) campaigns.push(campaign);
    const made = {
      id: ulid("promo", 100 + promotions.length),
      code: body.code,
      type: body.type,
      status: body.status,
      is_automatic: body.is_automatic,
      application_method: body.application_method,
      rules: [],
      campaign,
      metadata: body.metadata ?? {},
    };
    promotions.unshift(made);
    return [200, { promotion: made }];
  }
  const promo = promotions.find((x) => x.id === id);
  if (!promo) return notFound;
  if (sub === "rules/batch") {
    for (const r of body.create ?? []) {
      promo.rules.push({
        id: `prule_${promo.rules.length + 10}`,
        ...r,
        values: r.values.map((value) => ({ value })),
      });
    }
    for (const r of body.update ?? []) {
      const rule = promo.rules.find((x) => x.id === r.id);
      if (rule) rule.values = r.values.map((value) => ({ value }));
    }
    promo.rules = promo.rules.filter((r) => !(body.delete ?? []).includes(r.id));
    return [200, { created: [], updated: [], deleted: { ids: body.delete ?? [] } }];
  }
  if (sub === "activate") {
    if (!body.reason || body.reason.trim().length < 3) return invalid("reason");
    promo.status = "active";
    return [200, { margin_check: {} }];
  }
  if (req.method === "POST") {
    if (promotions.some((x) => x !== promo && x.code === body.code)) {
      return invalid(`Promotion with code: ${body.code}, already exists.`);
    }
    const method = { ...promo.application_method, ...(body.application_method ?? {}) };
    // The margin guard: 40% or more switched on sells something below the margin.
    const switching = (body.status ?? promo.status) === "active";
    if (switching && method.type === "percentage" && Number(method.value) >= 40) {
      return [409, { type: "not_allowed", code: "below_margin", message: "below margin" }];
    }
    if ("code" in body) promo.code = body.code;
    if ("status" in body) promo.status = body.status;
    if ("metadata" in body) promo.metadata = body.metadata;
    if ("campaign_id" in body)
      promo.campaign = campaigns.find((x) => x.id === body.campaign_id) ?? null;
    promo.application_method = method;
  }
  return [200, { promotion: promo }];
}

/** For the e2e: a list or a promotion as the fake holds it now. */
export const promotionsState = () => ({ lists, promotions, campaigns, writes });
