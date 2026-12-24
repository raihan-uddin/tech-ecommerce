import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { ATTRIBUTE_MODULE } from "../modules/attribute";
import type AttributeModuleService from "../modules/attribute/service";
import { BRAND_MODULE } from "../modules/brand";
import type BrandModuleService from "../modules/brand/service";
import { CATALOGUE_ATTRIBUTES } from "./catalogue-attributes";
import { FILTER_PAGE_MODULE } from "../modules/filter-page";
import type FilterPageModuleService from "../modules/filter-page/service";
import { categoryIsPublic, categoryPublicPaths, type CategoryHandleRow } from "./redirects";

// Indexable filter landing pages (technical-seo-spec §5; issues 311, 859): the list staff keep in
// admin. A page is one category filtered by one brand (`/{category path}/{brand handle}`) or by
// one attribute value (`/{category path}/{slug}`, such as /cctv-camera/4mp). Every other filter
// combination is noindex (`filterIndexing`).

/** Most pages one installation keeps (the storefront loads them all). */
export const MAX_FILTER_PAGES = 500;

export type FilterPageIntro = { en: string; bn: string };

/** A language pair staff typed. An empty string in one language means "use the template there". */
export type TextPair = { en: string; bn: string };

export type FilterAttribute = {
  id: string;
  key: string;
  value: string;
  unit: string | null;
  /** The attribute's name ("Resolution"). */
  name: TextPair;
  /** What the heading shows ("4MP", "PoE"). */
  value_label: TextPair;
};

export type FilterPageView = {
  id: string;
  category_id: string;
  brand_id: string | null;
  attribute_id: string | null;
  attribute_value: string | null;
  /** As they are now; null when the category or the brand was deleted. */
  category: { handle: string; name: string } | null;
  brand: { handle: string; name: string } | null;
  attribute: FilterAttribute | null;
  /** Locale-free site path, or null when the category or the filter is gone. */
  path: string | null;
  /** The last segment of `path` (`dahua`, `4mp`). */
  slug: string | null;
  /** The shop shows it: the category and its parents are public, and a brand page's brand is on. */
  live: boolean;
  /** Staff marked it indexable. A thin listing is still noindex (the storefront's own rule). */
  published: boolean;
  intro: FilterPageIntro;
  seo_title: TextPair | null;
  h1: TextPair | null;
  seo_description: TextPair | null;
  /** Staff only: not on the Store API. */
  target_query: string | null;
  search_volume: number | null;
  demand_notes: string | null;
};

/** A live page as the Store API returns it. Demand fields stay in admin. */
export type StoreFilterPage = {
  category_id: string;
  category: string;
  brand: string | null;
  attribute: {
    key: string;
    value: string;
    unit: string | null;
    name: TextPair;
    value_label: TextPair;
  } | null;
  path: string;
  slug: string;
  published: boolean;
  intro: FilterPageIntro;
  seo_title: TextPair | null;
  h1: TextPair | null;
  seo_description: TextPair | null;
  /**
   * A published product with this brand or attribute value is in the category or under it (the
   * sitemap's thin-page rule, issue 798). Read with one query and kept HAS_PRODUCTS_TTL_MS.
   */
  has_products: boolean;
};

/** One value staff can pick for an attribute page. */
export type FacetChoice = {
  id: string;
  key: string;
  label: TextPair;
  unit: string | null;
  type: string;
  /** `label` in the list staff pick from, `heading` on the page (they differ for yes/no). */
  values: { value: string; label: TextPair; heading: TextPair }[];
};

type Row = {
  id: string;
  category_id: string;
  brand_id: string | null;
  attribute_id: string | null;
  attribute_value: string | null;
  slug: string | null;
  intro: unknown;
  seo_title: unknown;
  h1: unknown;
  seo_description: unknown;
  published: boolean;
  target_query: string | null;
  search_volume: number | null;
  demand_notes: string | null;
};

type AttrRow = {
  id: string;
  key: string;
  label: unknown;
  type: string;
  unit: string | null;
  options: { value: string; label?: { en?: string; bn?: string } }[] | null;
};

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** A pair without Bangla keeps its English (issue 1818); one without English is no pair. */
const pair = (value: unknown): TextPair | null => {
  if (!value || typeof value !== "object") return null;
  const v = value as { en?: unknown; bn?: unknown };
  if (typeof v.en !== "string") return null;
  return { en: v.en, bn: typeof v.bn === "string" ? v.bn : "" };
};

const labelPair = (value: unknown, fallback: string): TextPair => {
  const p = pair(value);
  return { en: p?.en?.trim() || fallback, bn: p?.bn?.trim() || p?.en?.trim() || fallback };
};

/**
 * An attribute's name. Without Bangla, the standard Bangla word for the English name, as in the
 * storefront's filters and spec table (`attributeName` there; issue 1818).
 */
const attributeName = (attribute: Pick<AttrRow, "key" | "label">): TextPair => {
  const name = labelPair(attribute.label, attribute.key);
  const standard = CATALOGUE_ATTRIBUTES.find((a) => a.label.en === name.en)?.label.bn;
  return { en: name.en, bn: pair(attribute.label)?.bn.trim() || standard || name.en };
};

/** The number as the shop stores it: `4`, `2.8`. Not a number → null. */
export function canonicalNumber(raw: string): string | null {
  const v = raw.trim();
  if (!/^-?\d+(\.\d+)?$/.test(v)) return null;
  const n = Number(v);
  return Number.isFinite(n) ? String(n) : null;
}

/**
 * The clean last segment of an attribute page (technical-seo-spec §2, §5). A number with a
 * letter unit is the value plus the unit (`4` + `MP` → `4mp`, `16` + `GB` → `16gb`). Anything
 * else is the attribute key and the value (`power` + `poe` → `power-poe`), so two attributes
 * cannot share an address.
 */
export function attributePageSlug(key: string, value: string, unit: string | null): string | null {
  const unitToken = unit && /^[A-Za-z]{1,8}$/.test(unit) ? unit.toLowerCase() : "";
  const numeric = canonicalNumber(value);
  const raw = numeric !== null && unitToken ? `${numeric}${unitToken}` : `${key}-${value}`;
  const slug = raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .replace(/-{2,}/g, "-");
  return SLUG.test(slug) ? slug : null;
}

/**
 * What a heading shows for a value: the option's label, `4MP` for a number with a unit, or for a
 * yes/no attribute its name: "Audio", "অডিওসহ" ("PoE-সহ" after a Latin letter or digit). "No" is
 * not offered for a new page; a page that has it says "No Audio", "অডিও ছাড়া".
 */
export function valueLabel(
  attribute: Pick<AttrRow, "key" | "label" | "type" | "unit" | "options">,
  value: string,
): TextPair {
  const option = attribute.options?.find((o) => o.value === value);
  if (option?.label) return labelPair(option.label, value);
  if (attribute.type === "number" && attribute.unit && /^[A-Za-z]{1,8}$/.test(attribute.unit)) {
    const shown = `${value}${attribute.unit}`;
    return { en: shown, bn: shown };
  }
  if (attribute.type === "boolean") {
    const name = attributeName(attribute);
    return value === "true"
      ? { en: name.en, bn: `${name.bn}${/[A-Za-z0-9]$/.test(name.bn) ? "-" : ""}সহ` }
      : { en: `No ${name.en}`, bn: `${name.bn} ছাড়া` };
  }
  return { en: value, bn: value };
}

const numberText = (raw: unknown): string | null => {
  if (raw === null || raw === undefined) return null;
  const n = Number(raw);
  return Number.isFinite(n) ? String(n) : null;
};

/** The stored product value as the string a filter page keeps. */
function storedValues(row: {
  value_text?: string | null;
  value_list?: string[] | null;
  value_number?: unknown;
  value_bool?: boolean | null;
}): string[] {
  if (row.value_list?.length) return row.value_list.map(String);
  if (row.value_text) return [row.value_text];
  if (row.value_bool !== null && row.value_bool !== undefined)
    return [row.value_bool ? "true" : "false"];
  const n = numberText(row.value_number);
  return n === null ? [] : [n];
}

/** This category and every category under it. */
function descendantIds(
  categories: readonly { id: string; parent_category_id?: string | null }[],
  root: string,
): Set<string> {
  const children = new Map<string, string[]>();
  for (const c of categories) {
    if (!c.parent_category_id) continue;
    const list = children.get(c.parent_category_id) ?? [];
    list.push(c.id);
    children.set(c.parent_category_id, list);
  }
  const out = new Set<string>([root]);
  const queue = [root];
  for (let i = 0; i < queue.length; i++) {
    for (const child of children.get(queue[i]!) ?? []) {
      if (out.has(child)) continue;
      out.add(child);
      queue.push(child);
    }
  }
  return out;
}

/** The saved pages, oldest first, with the category's and filter's current names. */
export async function listFilterPageViews(
  container: MedusaContainer,
  filter: { id?: string; category_id?: string; brand_id?: string } = {},
): Promise<FilterPageView[]> {
  const rows = (await container
    .resolve<FilterPageModuleService>(FILTER_PAGE_MODULE)
    .listFilterPages(filter, { order: { created_at: "ASC" }, take: null })) as Row[];
  if (!rows.length) return [];

  const categories = (await container.resolve(Modules.PRODUCT).listProductCategories(
    {},
    {
      select: ["id", "handle", "name", "parent_category_id", "is_active", "is_internal"],
      take: null,
    },
  )) as (CategoryHandleRow & { name: string })[];
  const categoryById = new Map(categories.map((c) => [c.id, c]));
  const paths = categoryPublicPaths(categories);

  const brandIds = [...new Set(rows.flatMap((r) => (r.brand_id ? [r.brand_id] : [])))];
  const brands = brandIds.length
    ? await container
        .resolve<BrandModuleService>(BRAND_MODULE)
        .listBrands({ id: brandIds }, { select: ["id", "handle", "name", "is_active"], take: null })
    : [];
  const brandById = new Map(brands.map((b) => [b.id, b]));

  const attributeIds = [...new Set(rows.flatMap((r) => (r.attribute_id ? [r.attribute_id] : [])))];
  const attributes = attributeIds.length
    ? ((await container
        .resolve<AttributeModuleService>(ATTRIBUTE_MODULE)
        .listAttributes(
          { id: attributeIds },
          { select: ["id", "key", "label", "type", "unit", "options"], take: null },
        )) as AttrRow[])
    : [];
  const attributeById = new Map(attributes.map((a) => [a.id, a]));

  const taken = new Set<string>();
  return rows.map((row) => {
    const category = categoryById.get(row.category_id);
    const brand = row.brand_id ? brandById.get(row.brand_id) : undefined;
    const attribute = row.attribute_id ? attributeById.get(row.attribute_id) : undefined;
    const categoryPath = paths.get(row.category_id);
    // An attribute page's address is the one stored when it was made, so editing the
    // attribute's key or unit does not move it. A row from before the column derives it.
    const slug = brand
      ? brand.handle
      : attribute && row.attribute_value
        ? (row.slug ?? attributePageSlug(attribute.key, row.attribute_value, attribute.unit))
        : null;
    // Two pages must not share an address. The first (oldest) keeps it.
    const pathKey = categoryPath && slug ? `${categoryPath}/${slug}` : null;
    const clash = pathKey ? taken.has(pathKey) : false;
    if (pathKey && !clash) taken.add(pathKey);
    const attributeView: FilterAttribute | null =
      attribute && row.attribute_value
        ? {
            id: attribute.id,
            key: attribute.key,
            value: row.attribute_value,
            unit: attribute.unit,
            name: attributeName(attribute),
            value_label: valueLabel(attribute, row.attribute_value),
          }
        : null;
    const brandOk = !!brand?.is_active;
    const attributeOk = !!attributeView && !!slug;
    return {
      id: row.id,
      category_id: row.category_id,
      brand_id: row.brand_id,
      attribute_id: row.attribute_id,
      attribute_value: row.attribute_value,
      category: category ? { handle: category.handle, name: category.name } : null,
      brand: brand ? { handle: brand.handle, name: brand.name } : null,
      attribute: attributeView,
      path: categoryPath && slug && !clash ? `${categoryPath}/${slug}` : null,
      slug: slug && !clash ? slug : null,
      live:
        !!categoryPath &&
        !clash &&
        categoryIsPublic(row.category_id, categoryById) &&
        (row.brand_id ? brandOk : attributeOk),
      published: row.published !== false,
      intro: pair(row.intro) ?? { en: "", bn: "" },
      seo_title: pair(row.seo_title),
      h1: pair(row.h1),
      seo_description: pair(row.seo_description),
      target_query: row.target_query,
      search_volume:
        row.search_volume === null || row.search_volume === undefined
          ? null
          : Number(row.search_volume),
      demand_notes: row.demand_notes,
    };
  });
}

/** How long `has_products` is kept per process: the storefront caches the list longer. */
export const HAS_PRODUCTS_TTL_MS = 60_000;

/** brand id, or attribute id + NUL + value → the categories its published products are in. */
type ProductCategories = Map<string, Set<string>>;

const attributeKey = (attributeId: string, value: string) => `${attributeId}\u0000${value}`;

/**
 * One query: the categories of the published products that have these brands or attribute
 * values. A product redirected to its successor is listed nowhere on the shop, so it is left out
 * here too (the storefront's `isRedirectedToSuccessor`).
 */
async function readProductCategories(
  container: MedusaContainer,
  brandIds: readonly string[],
  attributeIds: readonly string[],
): Promise<ProductCategories> {
  const out: ProductCategories = new Map();
  if (!brandIds.length && !attributeIds.length) return out;
  const pg = container.resolve(ContainerRegistrationKeys.PG_CONNECTION);
  const shown = `p.deleted_at is null and p.status = 'published'
    and not coalesce(p.metadata->'manufacturer_discontinued' = 'true'::jsonb
      and p.metadata->'redirect_to_successor' = 'true'::jsonb
      and jsonb_typeof(p.metadata->'successor_id') = 'string'
      and btrim(p.metadata->>'successor_id') <> '', false)`;
  const { rows } = (await pg.raw(
    `select distinct null::text as brand_id, v.attribute_id, v.value_text, v.value_list,
            v.value_number, v.value_bool, c.product_category_id as category_id
       from product_attribute_value v
       join product p on p.id = v.product_id and ${shown}
       join product_category_product c on c.product_id = p.id
      where v.deleted_at is null and v.attribute_id = any(?)
     union all
     select distinct l.brand_id, null::text, null::text, null::text[], null::numeric, null::boolean,
            c.product_category_id
       from product_product_brand_brand l
       join product p on p.id = l.product_id and ${shown}
       join product_category_product c on c.product_id = p.id
      where l.deleted_at is null and l.brand_id = any(?)`,
    [[...attributeIds], [...brandIds]],
  )) as {
    rows: {
      brand_id: string | null;
      attribute_id: string | null;
      value_text: string | null;
      value_list: string[] | null;
      value_number: unknown;
      value_bool: boolean | null;
      category_id: string;
    }[];
  };
  const add = (key: string, category: string) => {
    const set = out.get(key) ?? new Set<string>();
    set.add(category);
    out.set(key, set);
  };
  for (const row of rows) {
    if (row.brand_id) add(row.brand_id, row.category_id);
    else if (row.attribute_id) {
      for (const v of storedValues(row)) add(attributeKey(row.attribute_id, v), row.category_id);
    }
  }
  return out;
}

let productCategoriesCache: { key: string; at: number; read: Promise<ProductCategories> } | null =
  null;

/** `readProductCategories`, kept HAS_PRODUCTS_TTL_MS for the same pages. A failed read is not kept. */
function cachedProductCategories(
  container: MedusaContainer,
  brandIds: readonly string[],
  attributeIds: readonly string[],
): Promise<ProductCategories> {
  const key = JSON.stringify([[...brandIds].sort(), [...attributeIds].sort()]);
  const hit = productCategoriesCache;
  if (hit && hit.key === key && Date.now() - hit.at < HAS_PRODUCTS_TTL_MS) return hit.read;
  const read = readProductCategories(container, brandIds, attributeIds);
  productCategoriesCache = { key, at: Date.now(), read };
  read.catch(() => {
    if (productCategoriesCache?.read === read) productCategoriesCache = null;
  });
  return read;
}

/** Test helper: forget the kept `has_products` answer. */
export function resetHasProductsCache() {
  productCategoriesCache = null;
}

/** The pages the shop can open, published or not. Demand fields are left out. */
export async function listStoreFilterPages(container: MedusaContainer): Promise<StoreFilterPage[]> {
  const views = (await listFilterPageViews(container)).filter((p) => p.live && p.path && p.slug);
  if (!views.length) return [];
  const brandIds = [...new Set(views.flatMap((p) => (p.brand_id ? [p.brand_id] : [])))];
  const attributeIds = [...new Set(views.flatMap((p) => (p.attribute ? [p.attribute.id] : [])))];
  const [productCategories, categories] = await Promise.all([
    cachedProductCategories(container, brandIds, attributeIds),
    container
      .resolve(Modules.PRODUCT)
      .listProductCategories({}, { select: ["id", "parent_category_id"], take: null }) as Promise<
      { id: string; parent_category_id?: string | null }[]
    >,
  ]);
  const hasProducts = (p: FilterPageView) => {
    const key = p.attribute ? attributeKey(p.attribute.id, p.attribute.value) : p.brand_id;
    const inProducts = key ? productCategories.get(key) : undefined;
    if (!inProducts?.size) return false;
    for (const id of descendantIds(categories, p.category_id)) if (inProducts.has(id)) return true;
    return false;
  };
  return views.map((p) => ({
    category_id: p.category_id,
    category: p.category!.handle,
    brand: p.brand?.handle ?? null,
    attribute: p.attribute
      ? {
          key: p.attribute.key,
          value: p.attribute.value,
          unit: p.attribute.unit,
          name: p.attribute.name,
          value_label: p.attribute.value_label,
        }
      : null,
    path: p.path!,
    slug: p.slug!,
    published: p.published,
    intro: p.intro,
    seo_title: p.seo_title,
    h1: p.h1,
    seo_description: p.seo_description,
    has_products: hasProducts(p),
  }));
}

/**
 * The indexing contract for a category's filter URL (issues 311, 859). `filters` are the filters
 * applied on the category, by name (`brand`, or `attr_<key>` for a spec). Only one brand, or one
 * attribute value, and nothing else, when that page is on the list and published, is indexable.
 * Every other combination is `noindex`. The thin-page rule (no products) is the storefront's.
 */
export function filterIndexing(
  pages: readonly StoreFilterPage[],
  categoryId: string,
  filters: Readonly<Record<string, readonly string[]>>,
): { noindex: boolean; filter_page: StoreFilterPage | null } {
  const names = Object.keys(filters);
  if (names.length !== 1) return { noindex: true, filter_page: null };
  const name = names[0]!;
  const values = filters[name] ?? [];
  if (values.length !== 1) return { noindex: true, filter_page: null };
  const value = values[0]!;
  const page = pages.find((p) => {
    if (p.category_id !== categoryId || !p.published) return false;
    if (name === "brand") return p.brand === value;
    if (name.startsWith("attr_")) {
      return p.attribute?.key === name.slice("attr_".length) && p.attribute.value === value;
    }
    return false;
  });
  return { noindex: !page, filter_page: page ?? null };
}

/**
 * The attribute values staff can turn into a page on this category: the category's filters
 * (issue 310), each with its defined options or the values products in the category already have.
 */
export async function listFacetChoices(
  container: MedusaContainer,
  categoryId: string,
): Promise<FacetChoice[]> {
  const attributes = container.resolve<AttributeModuleService>(ATTRIBUTE_MODULE);
  const links = await attributes.listCategoryAttributes(
    { category_id: categoryId, is_facet: true },
    { select: ["attribute_id", "rank"], order: { rank: "ASC" }, take: null },
  );
  if (!links.length) return [];
  const defs = (await attributes.listAttributes(
    { id: links.map((l) => l.attribute_id) },
    { select: ["id", "key", "label", "type", "unit", "options"], take: null },
  )) as AttrRow[];
  const byId = new Map(defs.map((d) => [d.id, d]));

  const categories = (await container
    .resolve(Modules.PRODUCT)
    .listProductCategories({}, { select: ["id", "parent_category_id"], take: null })) as {
    id: string;
    parent_category_id?: string | null;
  }[];
  const inCategory = descendantIds(categories, categoryId);

  const rows = (await attributes.listProductAttributeValues(
    { attribute_id: links.map((l) => l.attribute_id) },
    {
      select: [
        "product_id",
        "attribute_id",
        "value_text",
        "value_list",
        "value_number",
        "value_bool",
      ],
      take: null,
    },
  )) as {
    product_id: string;
    attribute_id: string;
    value_text: string | null;
    value_list: string[] | null;
    value_number: unknown;
    value_bool: boolean | null;
  }[];
  const productIds = [...new Set(rows.map((r) => r.product_id))];
  const inSet = new Set<string>();
  const query = container.resolve(ContainerRegistrationKeys.QUERY);
  for (let i = 0; i < productIds.length; i += 200) {
    const { data } = await query.graph({
      entity: "product",
      fields: ["id", "categories.id"],
      filters: { id: productIds.slice(i, i + 200) },
    });
    for (const product of data as { id: string; categories?: { id: string }[] | null }[]) {
      if ((product.categories ?? []).some((c) => inCategory.has(c.id))) inSet.add(product.id);
    }
  }

  const fromProducts = new Map<string, Set<string>>();
  for (const row of rows) {
    if (!inSet.has(row.product_id)) continue;
    const set = fromProducts.get(row.attribute_id) ?? new Set<string>();
    for (const v of storedValues(row)) set.add(v);
    fromProducts.set(row.attribute_id, set);
  }

  return links.flatMap((link) => {
    const def = byId.get(link.attribute_id);
    if (!def) return [];
    const values = new Map<string, TextPair>();
    for (const option of def.options ?? []) {
      if (option.value) values.set(option.value, labelPair(option.label, option.value));
    }
    for (const value of fromProducts.get(def.id) ?? []) {
      if (def.type === "boolean") {
        // No new page for "no".
        if (value === "true") values.set(value, { en: "Yes", bn: "হ্যাঁ" });
      } else if (!values.has(value)) values.set(value, valueLabel(def, value));
    }
    return [
      {
        id: def.id,
        key: def.key,
        label: attributeName(def),
        unit: def.unit,
        type: def.type,
        values: [...values.entries()]
          .map(([value, label]) => ({ value, label, heading: valueLabel(def, value) }))
          .sort((a, b) => a.value.localeCompare(b.value, "en")),
      },
    ];
  });
}
