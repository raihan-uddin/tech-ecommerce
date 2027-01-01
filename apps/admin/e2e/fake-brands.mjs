// Catalogue → Brands (issue 394) for e2e/fake-medusa.mjs: the list, one brand, its two writes
// (each refused 409 from an old version) and the delete, with the rights of the real route table.
// The first three are the ones the product screens know by name.

const id = (n) => `brand_01JG3Z8Q4W5E6R7T8Y9W0V1B${String(n).padStart(2, "0")}`;
const at = (n) => new Date(Date.UTC(2027, 0, 2, 8, 0, n)).toISOString();

let rows = [];
let clock = 0;
export function resetBrands() {
  clock = 0;
  const brand = (n, name, more = {}) => ({
    id: id(n),
    name,
    handle: name.toLowerCase().replaceAll(" ", "-"),
    logo_url: null,
    description: null,
    website: null,
    is_active: true,
    rank: n,
    content: null,
    product_count: 0,
    updated_at: at(0),
    ...more,
  });
  rows = [
    brand(1, "Acme Vision", {
      website: "https://acme.example",
      product_count: 2,
      description: { en: "Cameras for shops and homes.", bn: "দোকান ও বাসার ক্যামেরা।" },
      content: {
        faqs: [{ q: { en: "Is it genuine?", bn: "" }, a: { en: "Yes, with a bill.", bn: "" } }],
        official_partner: true,
        best_sellers: ["acme-dome-4mp"],
        seo_title: "Acme Vision cameras",
      },
    }),
    brand(2, "Bolt Networks", { product_count: 1 }),
    brand(3, "Clearview", { is_active: false }),
    ...Array.from({ length: 57 }, (_, i) => brand(i + 4, `Made-up brand ${i + 1}`, { rank: 50 })),
  ];
}
resetBrands();

/** Someone else changes the brand meanwhile. */
export function touchBrand(change) {
  Object.assign(rows[0], change, { updated_at: at(++clock) });
}

const no = (message, status = 400) => [status, { type: "invalid_data", message }];

/** `[status, answer]`, or undefined for what the product screens' own fakes answer. */
export function brandsRoute(req, url, body, me) {
  const can = (right) => me.permissions.includes(right);
  const refused = [403, { type: "not_allowed", message: "Your role does not allow this." }];
  const search = url.searchParams;
  if (url.pathname === "/admin/brands" && req.method === "GET" && search.has("offset")) {
    const q = (search.get("q") ?? "").toLowerCase();
    const found = rows
      .filter((b) => b.name.toLowerCase().includes(q) || b.handle.includes(q))
      .sort((a, b) => a.rank - b.rank || a.name.localeCompare(b.name));
    const from = Number(search.get("offset"));
    const brands = found
      .slice(from, from + Number(search.get("limit")))
      .map((b) => ({ ...b, updated_at: undefined }));
    return [200, { brands, count: found.length }];
  }
  const taken = (b, own) =>
    rows.some((r) => r.id !== own && (r.name === b.name || r.handle === b.handle));
  const TAKEN = "Another brand already has this name or handle.";
  if (url.pathname === "/admin/brands" && req.method === "POST" && "handle" in body) {
    if (!can("catalogue.edit")) return refused;
    if (taken(body)) return no(TAKEN);
    const made = { ...rows[0], content: null, description: null, ...body };
    rows.push({ ...made, id: id(99), product_count: 0, updated_at: at(++clock) });
    return [201, { brand: rows.at(-1) }];
  }
  const path = url.pathname.match(/^\/admin\/brands\/(brand_\w+)(\/content)?$/);
  const row = path && rows.find((b) => b.id === path[1]);
  // A deleted one is gone; any other id is for the product screens' fakes.
  if (!row)
    return path?.[1].startsWith(id(0).slice(0, -2)) ? [404, { message: "No brand" }] : undefined;
  if (req.method === "GET") return [200, { brand: row }];
  if (req.method === "DELETE") {
    if (!can("catalogue.edit")) return refused;
    if (row.product_count) return no("This brand still has products. Move them first.");
    rows = rows.filter((b) => b !== row);
    return [200, { id: row.id, object: "brand", deleted: true }];
  }
  const texts = can("catalogue.edit_content") && can("content.publish");
  if (!can("catalogue.edit") && !(path[2] && texts)) return refused;
  const { expected_updated_at: expected, ...data } = body;
  if (expected !== undefined && expected !== row.updated_at) {
    return [409, { type: "conflict", code: "brand_changed", message: "Changed meanwhile." }];
  }
  if (path[2]) {
    const { description, ...content } = data;
    Object.assign(row, { updated_at: at(++clock), content: { ...row.content, ...content } });
    if (description) row.description = description;
    return [200, { content: data, updated_at: row.updated_at }];
  }
  if (taken(data, row.id)) return no(TAKEN);
  Object.assign(row, data, { updated_at: at(++clock) });
  return [200, { brand: { ...row, product_count: undefined } }];
}
