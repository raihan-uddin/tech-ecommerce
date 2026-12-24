// Meilisearch `products` index stand-in (modules-and-apis §2.1) for e2e: documents built from the
// Store API fixtures; supports exactly the query forms the storefront sends (lib/catalog/meili.ts):
// q, page/hitsPerPage, sort, filter strings `<field> = <value>`, `<field> IN [<values>]` and
// `<field> >= <n>` / `<field> <= <n>`, facets → facetDistribution (+ facetStats for numbers). Start the storefront with MEILISEARCH_HOST=<mock url> and any
// MEILISEARCH_SEARCH_KEY to use it; without them the storefront uses the Store API fallback.
import { categories, products, saleUnitOf } from "./fixtures.ts";

type Doc = Record<string, unknown> & { attrs: Record<string, unknown> };

const byId = new Map(categories.map((c) => [c.id, c]));

/** The category's handle and all its ancestors' (a parent category facet/filter works). */
function withAncestors(id: string): string[] {
  const out: string[] = [];
  for (
    let c = byId.get(id);
    c;
    c = c.parent_category_id ? byId.get(c.parent_category_id) : undefined
  ) {
    out.push(c.handle);
  }
  return out;
}

const RANK = { in: 0, low: 1, out: 2 } as const;

export const docs: Doc[] = products
  .filter((p) => {
    const m = p.metadata as {
      manufacturer_discontinued?: boolean;
      redirect_to_successor?: boolean;
      successor_id?: string;
    };
    return !(
      m.manufacturer_discontinued === true &&
      m.redirect_to_successor === true &&
      m.successor_id
    );
  })
  .map((p) => {
    const v = p.variants[0]!;
    const callForPrice = v.price_info.call_for_price;
    const unit = saleUnitOf(p, v);
    // Mirrors the Store API fixture: a product without stock_state (i = 10) has none here either.
    const state = (p as { stock_state?: keyof typeof RANK }).stock_state;
    const titleBn = (p.metadata as { title_bn?: string }).title_bn;
    const attrs: Record<string, unknown> = {};
    for (const a of p.attribute_values) {
      attrs[a.attribute.key] =
        "value_bool" in a
          ? a.value_bool
          : "value_text" in a
            ? a.value_text
            : Number(a.value_number);
    }
    return {
      id: p.id,
      handle: p.handle,
      title: p.title,
      ...(titleBn ? { title_bn: titleBn } : {}),
      model_number: p.metadata.model_number,
      brand: p.brand.name,
      brand_handle: p.brand.handle,
      category_handles: p.categories.flatMap((c) => withAncestors(c.id)),
      attrs,
      price: callForPrice ? null : v.calculated_price.calculated_amount,
      // The former price, as the backend builds it: the base price above the one now.
      ...(!callForPrice && v.calculated_price.original_amount > v.calculated_price.calculated_amount
        ? { compare_at: v.calculated_price.original_amount }
        : {}),
      needs_photo: (p.metadata as { needs_photo?: boolean }).needs_photo === true,
      call_for_price: callForPrice,
      ...(state ? { stock_state: state } : {}),
      in_stock: state !== "out",
      stock_rank: RANK[state ?? "in"],
      seo_noindex: p.metadata.seo_noindex === true,
      // The card's variant is the cheapest: the first one in the fixtures.
      per_metre: unit.sold_by === "metre",
      min_quantity: unit.min,
      quantity_step: unit.step,
      discontinued:
        (p.metadata as { manufacturer_discontinued?: boolean }).manufacturer_discontinued === true,
      // As the backend builds them (lib/search/documents.ts): up to 3 "Label: value" lines, the
      // warranty in months, the variant only when there is exactly one, and the several-variants flag.
      key_specs: Object.entries(p.metadata.key_specs)
        .slice(0, 3)
        .map(([k, value]) => `${k}: ${value}`),
      warranty_months: p.metadata.warranty,
      ...(p.variants.length === 1 ? { variant_id: v.id } : {}),
      has_options: p.variants.length > 1,
      // A needs-photo product can still have a thumbnail in the index: the flag wins.
      thumbnail: p.thumbnail ?? "/brand/favicon.svg",
      created_at: Math.floor(Date.parse(p.created_at) / 1000),
    };
  });

const field = (d: Doc, name: string): unknown =>
  name.startsWith("attrs.") ? d.attrs[name.slice(6)] : d[name];

/** One filter string as the storefront writes it; throws on anything else (like Meilisearch). */
function matches(d: Doc, filter: string): boolean {
  const m = /^([\w.]+) (=|IN|>=|<=) (.+)$/.exec(filter);
  if (!m) throw new Error(`unsupported filter: ${filter}`);
  const [, name, op, raw] = m;
  if (op === ">=" || op === "<=") {
    const n = field(d, name!);
    return typeof n === "number" && (op === ">=" ? n >= Number(raw) : n <= Number(raw));
  }
  const wanted: unknown[] = op === "IN" ? JSON.parse(raw!) : [JSON.parse(raw!)];
  const value = field(d, name!);
  const values = Array.isArray(value) ? value : [value];
  return values.some((v) => wanted.some((w) => String(w) === String(v)));
}

export interface SearchBody {
  q?: string;
  page?: number;
  hitsPerPage?: number;
  filter?: string[];
  sort?: string[];
  facets?: string[];
  attributesToRetrieve?: string[];
  attributesToSearchOn?: string[];
}

export function search(body: SearchBody) {
  const text = (body.q ?? "").toLowerCase();
  // The title, and the Bangla name unless the query names its fields without it (issue 1714).
  const names = (d: Doc) => [
    d.title,
    body.attributesToSearchOn?.includes("title_bn") === false ? "" : (d.title_bn ?? ""),
  ];
  let hits = docs.filter(
    (d) =>
      (!text || names(d).some((n) => String(n).toLowerCase().includes(text))) &&
      (body.filter ?? []).every((f) => matches(d, f)),
  );
  const facetDistribution: Record<string, Record<string, number>> = {};
  const facetStats: Record<string, { min: number; max: number }> = {};
  for (const name of body.facets ?? []) {
    const counts: Record<string, number> = {};
    const numbers: number[] = [];
    for (const d of hits) {
      const value = field(d, name);
      for (const v of Array.isArray(value) ? value : [value]) {
        if (v === undefined || v === null) continue;
        counts[String(v)] = (counts[String(v)] ?? 0) + 1;
        if (typeof v === "number") numbers.push(v);
      }
    }
    facetDistribution[name] = counts;
    if (numbers.length) facetStats[name] = { min: Math.min(...numbers), max: Math.max(...numbers) };
  }
  // Ranking: the caller's sort, else relevance (here: stock_rank, as the last ranking rule).
  const sort = body.sort ?? ["stock_rank:asc"];
  hits = [...hits].sort((a, b) => {
    for (const s of sort) {
      const [key, dir] = s.split(":") as [string, "asc" | "desc"];
      const av = a[key] as number | boolean | null;
      const bv = b[key] as number | boolean | null;
      if (av === bv) continue;
      if (av === null) return 1; // nulls (call for price) last
      if (bv === null) return -1;
      return (av < bv ? -1 : 1) * (dir === "desc" ? -1 : 1);
    }
    return 0;
  });
  const page = body.page ?? 1;
  const per = body.hitsPerPage ?? 20;
  const pick = (d: Doc) =>
    body.attributesToRetrieve
      ? Object.fromEntries(body.attributesToRetrieve.map((k) => [k, d[k]]))
      : d;
  return {
    hits: hits.slice((page - 1) * per, page * per).map(pick),
    page,
    hitsPerPage: per,
    totalHits: hits.length,
    totalPages: Math.ceil(hits.length / per),
    facetDistribution,
    facetStats,
  };
}

/** GET /store/categories/:handle/facets (§1.3): spec facets for the camera categories. */
export const categoryFacets: Record<string, unknown[]> = Object.fromEntries(
  ["cctv-camera", "ip-camera"].map((h) => [
    h,
    [
      {
        key: "resolution_mp",
        label: { en: "Resolution", bn: "রেজোলিউশন" },
        type: "number",
        unit: "MP",
        display: "checkbox",
        options: null,
      },
      {
        key: "lens",
        label: { en: "Lens", bn: "লেন্স" },
        type: "text",
        unit: null,
        // Pill chips in the sidebar when the definition says chip (issue 969).
        display: "chip",
        options: null,
      },
      {
        key: "audio",
        label: { en: "Audio", bn: "অডিও" },
        type: "boolean",
        unit: null,
        display: "checkbox",
        options: null,
      },
    ],
  ]),
);
