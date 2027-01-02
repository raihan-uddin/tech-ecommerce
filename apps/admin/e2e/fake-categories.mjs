// Catalogue → Categories & filters (issue 391) for e2e/fake-medusa.mjs: the tree, one category with
// its version, the move with what the person saw, filters and filter pages. Rights and answers as
// apps/backend/src/api/admin/categories and lib/category-write.ts. On after POST /fake/categories.

import { createHash } from "node:crypto";

const ulid = (prefix, n) => `${prefix}_01JG3Z8Q4W5E6R7T8Y9W0V${String(n).padStart(4, "0")}`;
const CAT = (n) => ulid("pcat", n);

let on = false;
let tree = [];
let attributes = [];
let filters = [];
let pages = [];

function fresh() {
  const category = (n, name, handle, parent, rank, more = {}) => ({
    id: CAT(n),
    name,
    handle,
    parent_category_id: parent ? CAT(parent) : null,
    rank,
    is_active: true,
    is_internal: false,
    description: null,
    metadata: null,
    ...more,
  });
  tree = [
    category(1, "CCTV Camera", "cctv-camera", 0, 0, {
      description: "Cameras for homes, shops and offices.",
      metadata: {
        name_bn: "সিসিটিভি ক্যামেরা",
        seo_title: "CCTV Camera Price in Bangladesh | Shop",
        bottom_heading: { en: "Choosing a camera", bn: "" },
        bottom_text: { en: "Start with the place it has to watch.", bn: "" },
        faqs: [{ q: { en: "Indoor or outdoor?", bn: "" }, a: { en: "Outdoor is IP67.", bn: "" } }],
        icon: "camera",
      },
    }),
    category(2, "IP Camera", "ip-camera", 1, 0),
    category(3, "HD Camera", "hd-camera", 1, 1),
    category(4, "WiFi Camera", "wifi-camera", 1, 2),
    category(5, "NVR / DVR", "nvr-dvr", 0, 1),
    category(6, "Networking", "networking", 0, 2),
    category(7, "Router", "router", 6, 0),
    category(8, "Access Control", "access-control", 0, 3, { is_active: false }),
  ];
  const attribute = (n, key, en) => ({ id: ulid("attr", n), key, label: { en, bn: "" } });
  attributes = [
    attribute(1, "megapixels", "Megapixels"),
    attribute(2, "night_colour", "Night colour"),
    attribute(3, "audio", "Audio"),
    attribute(4, "range", "IR range"),
  ];
  filters = attributes.slice(0, 3).map((a, rank) => ({
    ...a,
    category: { rank, is_facet: rank < 2, display: "checkbox" },
  }));
  const page = (n, brand, slug, published, search_volume, live = true) => ({
    id: ulid("fpage", n),
    category: { id: CAT(1), name: "CCTV Camera", handle: "cctv-camera" },
    brand: { id: ulid("brand", n), name: brand, slug },
    attribute: null,
    path: `/cctv-camera/${slug}`,
    live,
    published,
    h1: null,
    search_volume,
  });
  pages = [
    page(1, "Acme", "acme", true, 720),
    page(2, "Bolt", "bolt", false, null),
    page(3, "Clearview", "clearview", true, 40, false),
  ];
}

export function resetCategories() {
  on = false;
}

/** `/fake/categories`: switches them on, or one is changed by a colleague. */
export function setCategoriesFake({ touch, swap, swapFilters } = {}) {
  if (!on) fresh();
  on = true;
  if (touch)
    Object.assign(
      tree.find((c) => c.id === touch.id),
      touch,
    );
  if (swap) for (const c of tree) c.rank = swap[c.id] ?? c.rank;
  if (swapFilters) filters.reverse();
}
export const categoriesState = () => ({ tree, filters, pages });

const versionOf = (c) =>
  createHash("sha256")
    .update(
      JSON.stringify([c.name, c.handle, c.description, c.is_active, c.is_internal, c.metadata]),
    )
    .digest("hex")
    .slice(0, 32);
const under = (parent) =>
  tree
    .filter((c) => (c.parent_category_id ?? null) === parent)
    .sort((a, b) => a.rank - b.rank || (a.id < b.id ? -1 : 1));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const NO = [403, { type: "not_allowed", message: "Your role does not allow this." }];
const changed = (code) => [409, { type: "conflict", code, message: "Changed meanwhile." }];

export function categoriesRoute(req, url, body, permissions) {
  if (!on) return undefined;
  const can = (key) => permissions.includes(key);
  const edit = can("catalogue.edit");
  const text = edit || (can("catalogue.edit_content") && can("content.publish"));
  const post = req.method === "POST";
  const path = url.pathname;

  if (path === "/admin/product-categories") {
    if (!post) return [200, { product_categories: tree, count: tree.length }];
    if (!edit) return NO;
    const handle = body.handle ?? body.name.toLowerCase().replace(/[^a-z0-9]+/g, "-");
    if (tree.some((c) => c.handle === handle)) {
      return [400, { type: "invalid_data", message: `Product category with handle: ${handle}` }];
    }
    const made = {
      id: CAT(100 + tree.length),
      is_internal: false,
      description: null,
      metadata: null,
      ...body,
      handle,
      rank: under(body.parent_category_id).length,
    };
    tree.push(made);
    return [200, { product_category: made }];
  }
  if (path === "/admin/categories/product-counts") {
    const own = (c) => Number(c.id.slice(-2)) * 11;
    const total = (c) => own(c) + under(c.id).reduce((sum, child) => sum + total(child), 0);
    return [200, { counts: Object.fromEntries(tree.map((c) => [c.id, { own: own(c), total: total(c) }])) }]; // prettier-ignore
  }
  if (path === "/admin/attributes") {
    const rows = url.searchParams.get("category_id") === CAT(1) ? filters : [];
    return [200, { attributes: url.searchParams.has("category_id") ? rows : attributes }];
  }
  if (path === "/admin/filter-pages") {
    return [200, { filter_pages: url.searchParams.get("category_id") === CAT(1) ? pages : [], facets: [] }]; // prettier-ignore
  }
  const page = path.match(/^\/admin\/filter-pages\/(\w+)$/);
  if (page) {
    if (!text) return NO;
    const found = pages.find((p) => p.id === page[1]);
    Object.assign(found, body);
    return [200, { filter_page: found }];
  }

  const match = path.match(
    /^\/admin\/(?:product-categories|categories)\/(pcat_\w+)(?:\/(content|move|attributes))?$/,
  );
  if (!match) return undefined;
  const category = tree.find((c) => c.id === match[1]);
  if (!category) return [404, { type: "not_found", message: "Not found" }];
  const what = match[2];
  if (!post) return [200, { product_category: category, version: versionOf(category) }];
  if (!(what === "content" ? text : edit)) return NO;
  if (what === "move") {
    const parent = body.parent_category_id;
    const siblings = under(parent).map((c) => c.id);
    // As lib/category-handle.ts: the top level has no room for a page of the shop itself.
    if (!parent && category.handle === "search") {
      return [400, { type: "invalid_data", message: "This address is a page of the shop itself." }];
    }
    if (
      category.parent_category_id !== body.expected.parent_category_id ||
      (body.position !== undefined && !same(siblings, body.expected.siblings))
    ) {
      return changed("category_tree_changed");
    }
    category.parent_category_id = parent;
    const next = siblings.filter((id) => id !== category.id);
    next.splice(body.position ?? next.length, 0, category.id);
    next.forEach((id, rank) => (tree.find((c) => c.id === id).rank = rank));
    return [200, { siblings: next }];
  }
  if (what === "attributes") {
    const ids = filters.map((f) => f.id);
    if (body.order) {
      if (!same(ids, body.expected_order)) return changed("category_filters_changed");
      filters = body.order.map((id) => filters.find((f) => f.id === id));
    } else if (body.add) {
      const added = attributes.find((a) => a.id === body.add);
      filters.push({ ...added, category: { rank: 9, is_facet: true, display: "checkbox" } });
    } else if (body.remove) {
      filters = filters.filter((f) => f.id !== body.remove);
    } else {
      const { attribute_id, ...change } = body;
      Object.assign(filters.find((f) => f.id === attribute_id).category, change);
    }
    return [200, {}];
  }
  const { expected_version, ...change } = body;
  if (expected_version && expected_version !== versionOf(category)) {
    return changed("category_changed");
  }
  if (what === "content") {
    const { description, ...metadata } = change;
    if (description !== undefined) category.description = description;
    category.metadata = { ...category.metadata, ...metadata };
    return [200, { content: change, version: versionOf(category) }];
  }
  if (change.handle && tree.some((c) => c !== category && c.handle === change.handle)) {
    return [400, { type: "invalid_data", message: "handle already exists" }];
  }
  Object.assign(category, change);
  return [200, { product_category: category, version: versionOf(category) }];
}
