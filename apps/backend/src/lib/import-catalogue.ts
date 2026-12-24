import { createHash } from "node:crypto";
import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules, ProductStatus } from "@medusajs/framework/utils";
import {
  createInventoryLevelsWorkflow,
  createProductCategoriesWorkflow,
  updateProductCategoriesWorkflow,
  createProductsWorkflow,
  updateProductsWorkflow,
  updateProductVariantsWorkflow,
} from "@medusajs/medusa/core-flows";
import { ATTRIBUTE_MODULE } from "../modules/attribute";
import type AttributeModuleService from "../modules/attribute/service";
import { toTypedValue, type AttributeDef, type TypedValue } from "../modules/attribute/typed-value";
import { AUDIT_LOG_MODULE } from "../modules/audit-log";
import type AuditLogModuleService from "../modules/audit-log/service";
import { BRAND_MODULE } from "../modules/brand";
import type BrandModuleService from "../modules/brand/service";
import { FILTER_PAGE_MODULE } from "../modules/filter-page";
import type FilterPageModuleService from "../modules/filter-page/service";
import { PRICING_EXTRAS_MODULE } from "../modules/pricing-extras";
import type PricingExtrasModuleService from "../modules/pricing-extras/service";
import { recordAudit } from "./audit/record";
import { CATALOGUE_ATTRIBUTES } from "./catalogue-attributes";
import type { CategoryFacet } from "./category-facets";
import type { ClientFilterPage } from "./client";
import { CURRENCY } from "./seed-store";
import { withStockLock } from "./stock-lock";

/** Price and cost refreshes by the loader are audited as the system (#294, #67). */
const SYSTEM_IMPORT = {
  actor: { user_id: null, role: null },
  source: "system" as const,
};

/**
 * Loads `catalogue_merged.json` (packages/catalogue-import, #60–#63) into Medusa (#64).
 *
 * Idempotent per `product.external_id` (= ERP id): a second run creates nothing. Existing
 * products only get price (removed when the file has none), cost and call-for-price refreshed
 * (pre-launch refresh, #67; never the price or call-for-price of a variant whose "Sold by" staff
 * have set, issue 840: its price is theirs, e.g. a coil), and a draft is promoted to published only while its status is still
 * the one the loader set (`metadata.import_status`); the name and copy (title, description, key
 * specs, features) are refreshed from the file only while they are still the text the loader
 * last wrote (`metadata.import_copy`, a hash of it), so a staff edit is never overwritten; handles
 * and any status staff changed are left alone. A product whose file entry has no cost (`prices.cost` absent or null: a
 * shared catalogue, or no cost in the ERP) gets none, and a cost already in the store is kept.
 * Stock is NOT imported (untrusted, HANDOFF §5; the loader never reads `stock`): a variant
 * without a showroom level gets one of 0 until the go-live count (N6), and an existing level is
 * never changed. Backorders are always off (no selling on order, HANDOFF §2.6).
 */

/** The fields of one catalogue_merged.json product that the loader reads. */
export type ImportProduct = {
  erp_id: number;
  external_id: string;
  sku: string;
  handle: string;
  name: string;
  erp_name: string;
  model_number: string | null;
  mpn: string | null;
  brand: { name: string; handle: string } | null;
  category: { handle: string; path: string; is_leaf: boolean };
  /** cost: absent in a shared catalogue's file, null when the ERP has none. Both: cost untouched. */
  prices: { cash: number | null; card: number | null; cost?: number | null };
  call_for_price: boolean;
  metadata: Record<string, unknown>;
  warranty: number | null;
  content: {
    short_description: string;
    key_specs: Record<string, string>;
    features: string[];
  } | null;
  research: { confidence: string } | null;
  /** The text is the shop's own approved copy (merge.ts, copy.csv). */
  own_copy?: true;
  attributes: Record<string, string | number | boolean | string[]>;
  needs_check: boolean;
  status: "published" | "call_for_price" | "draft" | "discontinued" | "excluded";
  published: boolean;
};

export type ImportCategory = {
  handle: string;
  parent: string | null;
  name: string;
  /** Bangla name, stored as metadata `name_bn` (read by the storefront menu for /bn). */
  name_bn?: string;
  /** Icon-set name for tiles and the mobile menu, stored as metadata `icon` (#775). */
  icon?: string;
  /** Google product taxonomy id for the product feeds, stored as metadata `google_product_category` (#504). */
  google_product_category?: string;
};

/** The storefront metadata the loader sets on a category (empty values left out). */
const categoryMetadata = (c: ImportCategory) => ({
  ...(c.name_bn ? { name_bn: c.name_bn } : {}),
  ...(c.icon ? { icon: c.icon } : {}),
  ...(c.google_product_category ? { google_product_category: c.google_product_category } : {}),
});

export type ImportAction = "create" | "update" | "unchanged" | "skip";
export type ImportReportRow = {
  erp_id: number;
  handle: string;
  action: ImportAction;
  status: string;
  // Staff-only review data: kept in the report, never in public product metadata.
  erp_name: string;
  needs_check: boolean;
  research_confidence: string;
  notes: string;
};

/**
 * Product `metadata` is returned by the Store API, so it holds storefront keys only (lead
 * decision on #654). ERP name, review flags and research confidence go to the import report;
 * the ERP id is `external_id`. `import_status` is the status the loader last set, so a re-import
 * can tell whether staff changed it; the store filter hides it and `import_copy` from shoppers
 * (product-privacy.ts).
 */
export const PUBLIC_METADATA_KEYS = [
  "model_number",
  "mpn",
  "warranty",
  "key_specs",
  "features",
  "unit",
  "sell_by_length",
  "needs_photo",
  "seo_noindex",
  // Sold while in stock; unpublished after the go-live count at 0 (lead, 3 Dec).
  "manufacturer_discontinued",
  "import_status",
  // Hash of the text the loader last wrote: the copy refresh stops once staff change it.
  "import_copy",
] as const;

/** Keys earlier loader versions wrote to metadata; removed from existing products on re-import. */
const NON_PUBLIC_METADATA_KEYS = [
  "erp_id",
  "erp_name",
  "research_confidence",
  "needs_check",
  "primary_category_id",
];

/**
 * Which copy counts as checked (import.json). `copyApproved`: the owner approved the researched
 * copy, so a product with a description is no longer `unchecked_copy`, whatever the research
 * confidence. `ownCopy`: the shop writes its own copy (owner, 12 Dec 2026), so only the
 * shop's approved text counts (`own_copy` from copy.csv) and `copyApproved` does not.
 */
export type CopyRule = { copyApproved?: boolean; ownCopy?: boolean };

/**
 * Why the loader sets `seo_noindex` (merge.ts: published without a photo or without checked
 * copy). Stored as `metadata.seo_noindex_auto`, so `import:images` can lift `no_photo` and a
 * staff save of `seo_noindex` (which deletes the key) is never overridden.
 */
export function noindexReasons(p: ImportProduct, rule: CopyRule = {}): string[] {
  if (p.metadata.seo_noindex !== true) return [];
  const trusted = p.research?.confidence === "high" || p.research?.confidence === "medium";
  const reasons: string[] = [];
  if (p.metadata.needs_photo === true) reasons.push("no_photo");
  if (rule.ownCopy) {
    if (!(p.own_copy === true && p.content?.short_description)) reasons.push("unapproved_copy");
  } else if (!((trusted || rule.copyApproved) && p.content?.short_description))
    reasons.push("unchecked_copy");
  return reasons;
}

/**
 * Whether the file's text is the shop's own approved copy. A page that shows it is marked
 * `content_status: "unique"` (issue 303), the same fact the noindex rule above reads.
 */
const ownText = (p: ImportProduct, rule: CopyRule) =>
  rule.ownCopy === true && p.own_copy === true && !!p.content?.short_description;

type CopyText = {
  title: string;
  description: string | null | undefined;
  key_specs: unknown;
  features: unknown;
};

/** A short hash of a product's text, key order ignored (Postgres jsonb reorders keys). */
export function copyHash(t: CopyText): string {
  const specs =
    t.key_specs && typeof t.key_specs === "object" && !Array.isArray(t.key_specs)
      ? Object.entries(t.key_specs as Record<string, unknown>).sort(([a], [b]) =>
          a < b ? -1 : a > b ? 1 : 0,
        )
      : [];
  const features = Array.isArray(t.features) ? t.features : [];
  return createHash("sha256")
    .update(JSON.stringify([t.title, t.description || "", specs, features]))
    .digest("hex")
    .slice(0, 16);
}

/** The text the loader writes for a file product. */
const fileCopy = (p: ImportProduct): CopyText => ({
  title: p.name,
  description: p.content?.short_description || null,
  key_specs: p.content?.key_specs ?? {},
  features: p.content?.features ?? [],
});

export function publicMetadata(p: ImportProduct, importStatus: ProductStatus, rule: CopyRule = {}) {
  const reasons = noindexReasons(p, rule);
  // A merged file built before the copy was approved still carries `seo_noindex`: dropped when
  // the approval leaves no reason for it.
  const lifted = (rule.copyApproved || rule.ownCopy) && reasons.length === 0;
  const extra = Object.fromEntries(
    Object.entries(p.metadata).filter(
      ([k]) =>
        !(lifted && k === "seo_noindex") && (PUBLIC_METADATA_KEYS as readonly string[]).includes(k),
    ),
  );
  return {
    ...extra,
    model_number: p.model_number,
    mpn: p.mpn,
    warranty: p.warranty,
    key_specs: p.content?.key_specs ?? {},
    features: p.content?.features ?? [],
    import_status: importStatus,
    import_copy: copyHash(fileCopy(p)),
    ...(ownText(p, rule) ? { content_status: "unique" } : {}),
    ...(reasons.length ? { seo_noindex_auto: reasons } : {}),
  };
}

export type ImportResult = {
  dryRun: boolean;
  counts: Record<ImportAction, number> & {
    categories: number;
    categories_bn: number;
    /** Existing categories given their missing icon (#775). */
    categories_icon: number;
    brands: number;
    /** Bangla labels given to existing attributes and options that never had one. */
    attributes_bn: number;
    /** Values the shop refused (e.g. not one of the options): in the report, not on the product. */
    attribute_values_refused: number;
    /** Stored values the file replaced with another one: old and new are in the report. */
    attribute_values_changed: number;
    /** Options added to existing enum / enum_multi attributes (never removed or renamed). */
    attribute_options: number;
    /** New category → facet attribute links (#759). */
    category_facets: number;
    /** New filter landing pages from the client's starting list (#859). */
    filter_pages: number;
    /** Products given the default shipping profile (created, or existing without one). */
    shipping_profiles: number;
  };
  rows: ImportReportRow[];
  /** The options added (or, in a dry run, to add) per attribute: "power: +solar, +battery". */
  attributeOptions: string[];
};

const BATCH = 50;
const chunks = <T>(list: T[], size = BATCH): T[][] =>
  Array.from({ length: Math.ceil(list.length / size) }, (_, i) =>
    list.slice(i * size, i * size + size),
  );

/** Attribute values as the attribute module expects them (enum_multi accepts "PoE/12V"). */
export function toAttributeInput(values: ImportProduct["attributes"]): Record<string, unknown> {
  const types = new Map(CATALOGUE_ATTRIBUTES.map((a) => [a.key, a.type]));
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(values)) {
    if (!types.has(key)) continue; // unknown keys are reported by the caller
    out[key] =
      types.get(key) === "enum_multi" && typeof value === "string"
        ? value
            .split(/[/,+]/)
            .map((v) => v.trim().toLowerCase())
            .filter(Boolean)
        : value;
  }
  return out;
}

/**
 * Which Bangla labels staff removed: those an `attribute.update` in the activity log still shows in
 * its old values. An empty label without such an entry never had Bangla (issue 1818). An entry too
 * big to be stored whole cannot tell, so it counts as removed.
 */
async function removedBanglaLabels(container: MedusaContainer) {
  const entries = await container
    .resolve<AuditLogModuleService>(AUDIT_LOG_MODULE)
    .listAuditEntries(
      { action: "attribute.update", entity_type: "attribute" },
      { select: ["entity_id", "before"], take: null },
    );
  type Before = {
    _truncated?: boolean;
    label?: { bn?: string } | null;
    // The import's own entries list option values only.
    options?: (string | { value?: string; label?: { bn?: string } | null })[] | null;
  };
  const had = new Set<string>();
  for (const { entity_id: id, before } of entries) {
    const old = (before ?? {}) as Before;
    if (old._truncated) had.add(`${id}/*`);
    if (old.label?.bn) had.add(`${id}`);
    for (const o of old.options ?? []) {
      if (typeof o === "object" && o?.label?.bn) had.add(`${id}/=${o.value}`);
    }
  }
  return (id: string, option?: string) =>
    had.has(`${id}/*`) || had.has(option === undefined ? id : `${id}/=${option}`);
}

export async function importCatalogue(
  container: MedusaContainer,
  input: {
    categories: ImportCategory[];
    products: ImportProduct[];
    facets?: CategoryFacet[];
    filterPages?: ClientFilterPage[];
  },
  options: { dryRun?: boolean; now?: Date; forceCopy?: boolean } & CopyRule = {},
): Promise<ImportResult> {
  const dryRun = options.dryRun ?? false;
  const now = options.now ?? new Date();
  // Replace text staff edited with the file's (owner's call, e.g. approved copy must show).
  const forceCopy = options.forceCopy ?? false;
  const copyRule: CopyRule = {
    copyApproved: options.copyApproved ?? false,
    ownCopy: options.ownCopy ?? false,
  };
  const query = container.resolve(ContainerRegistrationKeys.QUERY);
  const link = container.resolve(ContainerRegistrationKeys.LINK);
  const productModule = container.resolve(Modules.PRODUCT);
  const inventory = container.resolve(Modules.INVENTORY);
  const brands = container.resolve<BrandModuleService>(BRAND_MODULE);
  const attributes = container.resolve<AttributeModuleService>(ATTRIBUTE_MODULE);
  const pricing = container.resolve<PricingExtrasModuleService>(PRICING_EXTRAS_MODULE);
  const filterPages = container.resolve<FilterPageModuleService>(FILTER_PAGE_MODULE);

  const [store] = await container.resolve(Modules.STORE).listStores({});
  const salesChannelId = store?.default_sales_channel_id;
  const locationId = store?.default_location_id;
  if (!salesChannelId || !locationId) {
    throw new Error("Store has no default sales channel or location: run the store seed first");
  }
  // Every product needs a shipping profile, or the cart cannot be completed (#756): the seed's
  // default profile, the one its delivery and pickup options use.
  const [shippingProfile] = await container
    .resolve(Modules.FULFILLMENT)
    .listShippingProfiles({ type: "default" }, { take: 1 });
  if (!shippingProfile) {
    throw new Error("No default shipping profile: run the store seed first");
  }

  const rows: ImportReportRow[] = [];
  const counts = {
    create: 0,
    update: 0,
    unchanged: 0,
    skip: 0,
    categories: 0,
    categories_bn: 0,
    categories_icon: 0,
    brands: 0,
    attributes_bn: 0,
    attribute_values_refused: 0,
    attribute_values_changed: 0,
    attribute_options: 0,
    category_facets: 0,
    filter_pages: 0,
    shipping_profiles: 0,
  };
  const report = (p: ImportProduct, action: ImportAction, notes = "") => {
    counts[action]++;
    rows.push({
      erp_id: p.erp_id,
      handle: p.handle,
      action,
      status: p.status,
      erp_name: p.erp_name,
      needs_check: p.needs_check,
      research_confidence: p.research?.confidence ?? "",
      notes,
    });
  };

  /** Adds to a product's row; with `changed`, one that said "unchanged" is an update after all. */
  const annotate = (p: ImportProduct, notes: string[], changed: boolean) => {
    if (!notes.length) return;
    const row = rows.find((x) => x.erp_id === p.erp_id)!;
    row.notes = [row.notes, ...notes].filter(Boolean).join("; ");
    if (changed && row.action === "unchanged") {
      row.action = "update";
      counts.unchanged--;
      counts.update++;
    }
  };

  // 1. Category tree (parents before children; existing categories are left as they are).
  const existingCats = await productModule.listProductCategories(
    { handle: input.categories.map((c) => c.handle) },
    { take: null },
  );
  const categoryId = new Map(existingCats.map((c) => [c.handle, c.id]));
  const pending = input.categories.filter((c) => !categoryId.has(c.handle));
  while (pending.length) {
    const ready = pending.filter((c) => !c.parent || categoryId.has(c.parent));
    if (!ready.length)
      throw new Error(`Category parent missing for: ${pending.map((c) => c.handle).join(", ")}`);
    counts.categories += ready.length;
    if (!dryRun) {
      const { result } = await createProductCategoriesWorkflow(container).run({
        input: {
          product_categories: ready.map((c) => ({
            name: c.name,
            handle: c.handle,
            is_active: true,
            parent_category_id: c.parent ? categoryId.get(c.parent)! : null,
            ...(Object.keys(categoryMetadata(c)).length ? { metadata: categoryMetadata(c) } : {}),
          })),
        },
      });
      for (const c of result) categoryId.set(c.handle, c.id);
    } else {
      for (const c of ready) categoryId.set(c.handle, `dry:${c.handle}`);
    }
    for (const c of ready) pending.splice(pending.indexOf(c), 1);
  }

  // 1b. Bangla names and icons on categories that already existed: fill a missing `name_bn` or
  //     `icon`, never overwrite one (a value edited in the admin wins), keep the rest of the
  //     metadata.
  for (const cat of existingCats) {
    const wanted = categoryMetadata(input.categories.find((c) => c.handle === cat.handle)!);
    const missing = Object.fromEntries(
      Object.entries(wanted).filter(([key]) => !cat.metadata?.[key]),
    );
    if ("name_bn" in missing) counts.categories_bn++;
    if ("icon" in missing) counts.categories_icon++;
    if (!dryRun && Object.keys(missing).length) {
      await updateProductCategoriesWorkflow(container).run({
        input: {
          selector: { id: cat.id },
          update: { metadata: { ...(cat.metadata ?? {}), ...missing } },
        },
      });
    }
  }

  // 2. Brands by handle.
  const wantedBrands = new Map(
    input.products.filter((p) => p.brand).map((p) => [p.brand!.handle, p.brand!.name]),
  );
  const existingBrands = await brands.listBrands(
    { handle: [...wantedBrands.keys()] },
    { take: null },
  );
  const brandId = new Map(existingBrands.map((b) => [b.handle, b.id]));
  const newBrands = [...wantedBrands].filter(([handle]) => !brandId.has(handle));
  counts.brands = newBrands.length;
  if (!dryRun && newBrands.length) {
    const created = await brands.createBrands(
      newBrands.map(([handle, name]) => ({ name, handle })),
    );
    for (const b of created) brandId.set(b.handle, b.id);
  }

  // 3. Attribute definitions (create missing; staff edits to existing ones are kept).
  const existingAttrs = await attributes.listAttributes({}, { take: null });
  const missingAttrs = CATALOGUE_ATTRIBUTES.filter(
    (a) => !existingAttrs.some((e) => e.key === a.key),
  );
  if (!dryRun && missingAttrs.length) {
    await attributes.createAttributes(
      missingAttrs.map((a) => ({
        ...a,
        options: (a.options ?? null) as Record<string, unknown> | null,
      })),
    );
  }
  // 3a. Bangla labels on attributes that already existed: fill an empty `bn`, never overwrite.
  //     It stays empty where staff removed it (the activity log has its old text) or renamed the
  //     English: our Bangla belongs to our English.
  const removed = await removedBanglaLabels(container);
  const missingAttrBn = existingAttrs.flatMap((e) => {
    const ours = CATALOGUE_ATTRIBUTES.find((a) => a.key === e.key)?.label;
    const label = (e.label ?? {}) as { en?: string; bn?: string };
    return ours?.bn && !label.bn && label.en === ours.en && !removed(e.id)
      ? [{ id: e.id, label: { ...label, bn: ours.bn } }]
      : [];
  });
  counts.attributes_bn = missingAttrBn.length;
  if (!dryRun && missingAttrBn.length) await attributes.updateAttributes(missingAttrBn);

  // 3c. Options of enum / enum_multi attributes that already existed: add the ones defined in
  //     catalogue-attributes.ts that are missing (e.g. power: solar, battery, usb_5v, #1366), so
  //     values using them are accepted. Never removed, reordered or renamed: staff edits and
  //     values already stored stay valid. Audited as the system, like the loader's other writes.
  //     Options already there get their Bangla by the rule of step 3a.
  type AttrOption = { value: string; label?: { en?: string; bn?: string } | null };
  const optionAdds = existingAttrs.flatMap((e) => {
    const def = CATALOGUE_ATTRIBUTES.find((a) => a.key === e.key);
    if (!def?.options?.length || (e.type !== "enum" && e.type !== "enum_multi")) return [];
    let filled = 0;
    const have = ((e.options ?? []) as unknown as AttrOption[])
      .filter((o) => o && typeof o.value === "string")
      .map((o) => {
        const named = def.options!.find((d) => d.value === o.value)?.label;
        if (!named?.bn || o.label?.bn || o.label?.en !== named.en || removed(e.id, o.value)) {
          return o;
        }
        filled++;
        return { ...o, label: named };
      });
    counts.attributes_bn += filled;
    const add = (def.options as AttrOption[]).filter((o) => !have.some((h) => h.value === o.value));
    return add.length || filled ? [{ id: e.id, key: e.key, have, add }] : [];
  });
  counts.attribute_options = optionAdds.reduce((n, a) => n + a.add.length, 0);
  const optionsAdded = optionAdds.filter((a) => a.add.length);
  const attributeOptions = optionsAdded.map(
    (a) => `${a.key}: ${a.add.map((o) => `+${o.value}`).join(", ")}`,
  );
  if (!dryRun && optionAdds.length) {
    await attributes.updateAttributes(
      optionAdds.map((a) => ({
        id: a.id,
        options: [...a.have, ...a.add] as unknown as Record<string, unknown>,
      })),
    );
    for (const a of optionsAdded) {
      await recordAudit(container, {
        ...SYSTEM_IMPORT,
        action: "attribute.update",
        entity_type: "attribute",
        entity_id: a.id,
        // "key" is redacted by the audit log: the attribute key goes as `attribute`.
        before: { attribute: a.key, options: a.have.map((o) => o.value) },
        after: { attribute: a.key, options: [...a.have, ...a.add].map((o) => o.value) },
      });
    }
  }

  // 3b. Category facets (#759): link each configured (category, attribute) pair once. Existing
  //     links are left as they are, so a re-run adds nothing and staff changes are kept. A pair
  //     staff took off a category (soft-deleted, issue 1125) counts as existing: never re-added.
  const facets = input.facets ?? [];
  if (facets.length) {
    const attrs = await attributes.listAttributes(
      { key: [...new Set(facets.map((f) => f.attribute))] },
      { take: null },
    );
    const attrId = new Map(attrs.map((a) => [a.key, a.id]));
    const linked = await attributes.listCategoryAttributes(
      { category_id: [...categoryId.values()].filter((id) => !id.startsWith("dry:")) },
      { withDeleted: true, take: null },
    );
    const has = new Set(linked.map((l) => `${l.category_id}/${l.attribute_id}`));
    const newFacets = facets.filter((f) => {
      const cat = categoryId.get(f.category);
      const attr = attrId.get(f.attribute);
      return !cat || !attr || !has.has(`${cat}/${attr}`);
    });
    counts.category_facets = newFacets.length;
    if (!dryRun && newFacets.length) {
      await attributes.createCategoryAttributes(
        newFacets.map((f) => {
          const category_id = categoryId.get(f.category);
          const attribute_id = attrId.get(f.attribute);
          if (!category_id || !attribute_id) {
            throw new Error(
              `Category facet ${f.category}/${f.attribute}: category or attribute missing`,
            );
          }
          return { category_id, attribute_id, rank: f.rank, is_facet: true, display: f.display };
        }),
      );
    }
  }

  // 3c. Filter landing pages (#859): each starting (category, brand) pair is created once. A
  //     pair that was ever saved, deleted ones too, is left alone: after the first import the
  //     list belongs to staff. A pair whose category or brand is not in the shop is left out.
  const startingPages = input.filterPages ?? [];
  if (startingPages.length) {
    const pageBrands = await brands.listBrands(
      { handle: [...new Set(startingPages.map((p) => p.brand))] },
      { select: ["id", "handle"], take: null },
    );
    const pageBrandId = new Map(pageBrands.map((b) => [b.handle, b.id]));
    // Categories of this import, and ones already in the shop that the import file does not list.
    const shopCats = await productModule.listProductCategories(
      { handle: [...new Set(startingPages.map((p) => p.category))] },
      { select: ["id", "handle"], take: null },
    );
    const pageCategoryId = new Map([
      ...shopCats.map((c) => [c.handle, c.id] as const),
      ...categoryId,
    ]);
    const saved = await filterPages.listFilterPages(
      {},
      { select: ["category_id", "brand_id"], withDeleted: true, take: null },
    );
    const has = new Set(saved.map((p) => `${p.category_id}/${p.brand_id}`));
    const newPages = startingPages.flatMap((p) => {
      const category_id = pageCategoryId.get(p.category);
      const brand_id = pageBrandId.get(p.brand);
      return category_id && brand_id && !has.has(`${category_id}/${brand_id}`)
        ? [{ category_id, brand_id, intro: p.intro }]
        : [];
    });
    counts.filter_pages = newPages.length;
    if (!dryRun && newPages.length) await filterPages.createFilterPages(newPages);
  }

  // 4. Products, upserted by external_id.
  const toImport = input.products.filter((p) => {
    if (p.status === "excluded") report(p, "skip", "excluded by owner rule");
    return p.status !== "excluded";
  });
  const existing = new Map<string, { id: string; variantId: string }>();
  for (const batch of chunks(toImport)) {
    const found = await productModule.listProducts(
      { external_id: batch.map((p) => p.external_id) },
      { relations: ["variants"], take: null },
    );
    for (const p of found) existing.set(p.external_id!, { id: p.id, variantId: p.variants[0]!.id });
  }

  // New products start as drafts and are published in step 10, when their specs and cost are
  // written: a load that stops in between leaves no half-finished product in the shop, and the
  // next one finds a draft of its own (step 5) and publishes it.
  const toPublish: string[] = [];
  const creates = toImport.filter((p) => !existing.has(p.external_id));
  for (const batch of chunks(creates)) {
    if (dryRun) {
      batch.forEach((p) => report(p, "create", p.published ? "" : "draft"));
      continue;
    }
    const { result } = await createProductsWorkflow(container).run({
      input: {
        products: batch.map((p) => ({
          title: p.name,
          handle: p.handle,
          status: ProductStatus.DRAFT,
          external_id: p.external_id,
          description: p.content?.short_description || undefined,
          category_ids: [categoryId.get(p.category.handle)!].filter(Boolean),
          sales_channels: [{ id: salesChannelId }],
          shipping_profile_id: shippingProfile.id,
          options: [{ title: "Default", values: ["Default"] }],
          metadata: publicMetadata(p, ProductStatus.DRAFT, copyRule),
          variants: [
            {
              title: "Default",
              sku: p.sku,
              options: { Default: "Default" },
              manage_inventory: true,
              allow_backorder: false,
              prices:
                p.prices.cash === null ? [] : [{ currency_code: CURRENCY, amount: p.prices.cash }],
            },
          ],
        })),
      },
    });
    for (const created of result) {
      const p = batch.find((b) => b.external_id === created.external_id)!;
      existing.set(p.external_id, { id: created.id, variantId: created.variants[0]!.id });
      if (p.published) toPublish.push(created.id);
      report(p, "create", p.published ? "" : `draft (${p.status})`);
    }
  }

  // 5. Refresh products that already existed: price (removed when the file has none), draft →
  //    published promotion while staff have not changed the status, non-public metadata cleanup.
  const updates = toImport.filter((p) => !creates.includes(p));
  // Variants whose "Sold by" staff have set (issue 840): their price may now be a coil's, so
  // the ERP's per-length price and its call-for-price flag are no longer written to them.
  const staffUnit = new Set<string>();
  for (const batch of chunks(updates)) {
    const { data } = await query.graph({
      entity: "product",
      fields: [
        "id",
        "status",
        "title",
        "description",
        "thumbnail",
        "metadata",
        "variants.id",
        "variants.metadata",
        "variants.prices.*",
      ],
      filters: { id: batch.map((p) => existing.get(p.external_id)!.id) },
    });
    type Current = {
      id: string;
      status: ProductStatus;
      title: string;
      description: string | null;
      thumbnail: string | null;
      metadata: Record<string, unknown> | null;
      variants: {
        id: string;
        metadata?: Record<string, unknown> | null;
        prices?: { amount: number; currency_code: string }[];
      }[];
    };
    const byId = new Map((data as unknown as Current[]).map((d) => [d.id, d]));
    for (const p of batch) {
      const { id, variantId } = existing.get(p.external_id)!;
      const current = byId.get(id)!;
      const variant = current.variants.find((v) => v.id === variantId);
      const price = variant?.prices?.find((x) => x.currency_code === CURRENCY)?.amount ?? null;
      const metadata = current.metadata ?? {};
      const notes: string[] = [];

      const kept = typeof variant?.metadata?.sold_by === "string";
      if (kept) {
        staffUnit.add(variantId);
        notes.push("kept: staff sale unit");
      } else if (price !== p.prices.cash) {
        notes.push(`price ${price ?? "none"} → ${p.prices.cash ?? "none"}`);
        if (!dryRun) {
          await updateProductVariantsWorkflow(container).run({
            input: {
              selector: { id: variantId },
              update: {
                prices:
                  p.prices.cash === null
                    ? []
                    : [{ currency_code: CURRENCY, amount: p.prices.cash }],
              },
            },
          });
          await recordAudit(container, {
            ...SYSTEM_IMPORT,
            action: "price.update",
            entity_type: "product_variant",
            entity_id: variantId,
            before: { amount: price, currency_code: CURRENCY },
            after: { amount: p.prices.cash, currency_code: CURRENCY },
          });
        }
      }

      const productUpdate: {
        title?: string;
        description?: string | null;
        metadata?: Record<string, unknown>;
      } = {};
      const promote =
        p.published &&
        current.status === ProductStatus.DRAFT &&
        metadata.import_status === ProductStatus.DRAFT;
      if (promote) {
        toPublish.push(id); // step 10
        notes.push("draft → published");
      }
      const stale = NON_PUBLIC_METADATA_KEYS.filter((k) => k in metadata);
      if (stale.length) {
        // An empty string removes a key (Medusa's metadata merge).
        productUpdate.metadata = Object.fromEntries(stale.map((k) => [k, ""]));
        notes.push(`removed metadata: ${stale.join(" ")}`);
      }
      // Copy refresh: the file's name and text, while the product still has the text the loader
      // last wrote. No `import_copy` (staff saved the product's metadata, or it was created
      // before this refresh existed) or a different text (staff edited it): left alone, unless
      // the run is told to replace it (`forceCopy`).
      const next = fileCopy(p);
      const nextHash = copyHash(next);
      const currentHash = copyHash({
        title: current.title,
        description: current.description,
        key_specs: metadata.key_specs,
        features: metadata.features,
      });
      let showsFileCopy = currentHash === nextHash;
      if (!showsFileCopy) {
        const loaderText = metadata.import_copy === currentHash;
        if (loaderText || forceCopy) {
          productUpdate.title = next.title;
          productUpdate.description = next.description ?? null;
          productUpdate.metadata = {
            ...productUpdate.metadata,
            key_specs: next.key_specs,
            features: next.features,
            import_copy: nextHash,
            // Whose text the page now shows: the shop's own copy, or not marked ("" removes
            // a mark staff gave the text that was replaced).
            content_status: ownText(p, copyRule) ? "unique" : "",
          };
          showsFileCopy = true;
          notes.push(loaderText ? "copy refreshed" : "copy replaced staff text");
        } else notes.push("kept: staff copy");
      } else if (metadata.import_copy !== nextHash) {
        productUpdate.metadata = { ...productUpdate.metadata, import_copy: nextHash };
      }
      // A page that already shows the shop's own copy and that nobody marked (loaded before
      // issue 303, or approved without a change of text) gets the mark; a staff mark is kept.
      if (
        showsFileCopy &&
        ownText(p, copyRule) &&
        !("content_status" in metadata) &&
        productUpdate.metadata?.content_status === undefined
      ) {
        productUpdate.metadata = { ...productUpdate.metadata, content_status: "unique" };
        notes.push("marked: own text");
      }
      // The loader's noindex: refreshed only while `seo_noindex_auto` is present (staff own it
      // after any save of `seo_noindex`, which deletes that key).
      if ("seo_noindex_auto" in metadata) {
        // A product that already has a photo (import:images or staff) is not "no photo".
        const reasons = noindexReasons(p, copyRule).filter(
          (r) => r !== "no_photo" || !current.thumbnail,
        );
        // Own copy: approved means these words. A page showing other text (staff kept theirs)
        // is not approved copy, so it stays noindex until it shows the approved text.
        if (copyRule.ownCopy && !showsFileCopy && !reasons.includes("unapproved_copy"))
          reasons.push("unapproved_copy");
        if (JSON.stringify(reasons) !== JSON.stringify(metadata.seo_noindex_auto)) {
          productUpdate.metadata = {
            ...productUpdate.metadata,
            ...(reasons.length
              ? { seo_noindex: true, seo_noindex_auto: reasons }
              : { seo_noindex: "", seo_noindex_auto: "" }),
          };
          notes.push(`noindex reasons: ${reasons.join(" ") || "none"}`);
        }
      }
      if (!dryRun && Object.keys(productUpdate).length) {
        await updateProductsWorkflow(container).run({
          input: {
            selector: { id },
            update: productUpdate,
            // Approved text replacing text already marked "unique" is still the shop's own: the
            // hook would take the unchanged mark for a leftover of the old text (issue 1739).
            additional_data: { description_approved: ownText(p, copyRule) },
          },
        });
      }

      report(p, notes.length ? "update" : "unchanged", notes.join("; "));
    }
  }
  // 5b. Products imported before #756 (or created without one) get the default profile.
  const missingProfile: string[] = [];
  for (const batch of chunks([...existing.values()])) {
    const { data } = await query.graph({
      entity: "product",
      fields: ["id", "shipping_profile.id"],
      filters: { id: batch.map((x) => x.id) },
    });
    for (const p of data as { id: string; shipping_profile?: { id: string } | null }[]) {
      if (!p.shipping_profile?.id) missingProfile.push(p.id);
    }
  }
  counts.shipping_profiles = missingProfile.length + creates.length;
  if (!dryRun && missingProfile.length) {
    await link.create(
      missingProfile.map((product_id) => ({
        [Modules.PRODUCT]: { product_id },
        [Modules.FULFILLMENT]: { shipping_profile_id: shippingProfile.id },
      })),
    );
  }

  // 5c. What step 8 writes, planned here so a dry run reports the same. The file adds a spec or
  //     replaces its value; it never removes one. A spec only the product has stays, also a value
  //     that is no option any more, and so does the stored value when the file's is refused.
  const attrDefs = new Map(
    [
      ...missingAttrs,
      ...existingAttrs.map((a) => {
        const adds = optionAdds.find((o) => o.id === a.id);
        return adds ? { ...a, options: [...adds.have, ...adds.add] } : a;
      }),
    ].map((a) => [a.key, a as AttributeDef]),
  );
  const isNew = new Set(creates.map((p) => p.external_id));
  const newValues: { p: ImportProduct; key: string; value: TypedValue }[] = [];
  const changedValues: ({ id: string } & TypedValue)[] = [];
  for (const batch of chunks(toImport)) {
    const productIds = batch.flatMap((p) =>
      isNew.has(p.external_id) ? [] : [existing.get(p.external_id)!.id],
    );
    const stored = productIds.length
      ? await attributes.listProductAttributeValues(
          { product_id: productIds },
          { relations: ["attribute"], take: null },
        )
      : [];
    const storedBy = new Map(stored.map((v) => [`${v.product_id}/${v.attribute.key}`, v]));
    for (const p of batch) {
      const productId = existing.get(p.external_id)?.id;
      const notes: string[] = [];
      let specsChanged = false;
      for (const [key, raw] of Object.entries(toAttributeInput(p.attributes))) {
        let value: TypedValue;
        try {
          value = toTypedValue(attrDefs.get(key)!, raw);
        } catch (err) {
          counts.attribute_values_refused++;
          notes.push(`attribute refused: ${(err as Error).message}`);
          continue;
        }
        const old = storedBy.get(`${productId}/${key}`);
        if (!old) {
          newValues.push({ p, key, value });
          if (isNew.has(p.external_id)) continue;
          notes.push(`spec added: ${key}=${specText(value)}`);
        } else if (specText(old) !== specText(value)) {
          changedValues.push({ id: old.id, ...value });
          counts.attribute_values_changed++;
          notes.push(`spec changed: ${key} ${specText(old)} → ${specText(value)}`);
        } else continue;
        specsChanged = true;
      }
      const unknown = Object.keys(p.attributes).filter(
        (k) => !CATALOGUE_ATTRIBUTES.some((a) => a.key === k),
      );
      if (unknown.length) notes.push(`unknown attributes skipped: ${unknown.join(" ")}`);
      annotate(p, notes, specsChanged);
    }
  }

  // 5d. What step 9 writes, planned here for the same reason. The report never has a cost amount.
  const loaded = toImport.filter((p) => !dryRun || !isNew.has(p.external_id));
  const all = loaded.map((p) => ({ p, ...existing.get(p.external_id)! }));
  const pricePlans = [];
  for (const batch of chunks(all)) {
    const variantIds = batch.map((x) => x.variantId);
    const [costs, infos] = await Promise.all([
      pricing.listVariantCosts({ variant_id: variantIds }, { take: null }),
      pricing.listVariantPriceInfos({ variant_id: variantIds }, { take: null }),
    ]);
    const costBy = new Map(costs.map((c) => [c.variant_id, c]));
    const infoBy = new Map(infos.map((i) => [i.variant_id, i]));
    const newCosts = batch.filter((x) => x.p.prices.cost != null && !costBy.has(x.variantId));
    const changedCosts = batch.filter((x) => {
      const c = costBy.get(x.variantId);
      return c && x.p.prices.cost != null && Number(c.cost_amount) !== Math.round(x.p.prices.cost);
    });
    const newInfos = batch.filter((x) => !infoBy.has(x.variantId));
    const changedInfos = batch.filter((x) => {
      const i = infoBy.get(x.variantId);
      return i && i.call_for_price !== x.p.call_for_price && !staffUnit.has(x.variantId);
    });
    pricePlans.push({ newCosts, changedCosts, costBy, newInfos, changedInfos, infoBy });
    for (const x of batch) {
      if (isNew.has(x.p.external_id)) continue;
      const notes: string[] = [];
      if (newCosts.includes(x)) notes.push("cost added");
      if (changedCosts.includes(x)) notes.push("cost changed");
      if (changedInfos.includes(x) || (newInfos.includes(x) && x.p.call_for_price))
        notes.push(`call for price: ${x.p.call_for_price ? "no → yes" : "yes → no"}`);
      annotate(x.p, notes, true);
    }
  }
  if (dryRun) return { dryRun, counts, rows, attributeOptions };

  // 6. Showroom inventory level (0 until the go-live count) for every variant.
  for (const batch of chunks(all)) {
    const { data } = await query.graph({
      entity: "product_variant",
      fields: ["id", "inventory_items.inventory_item_id"],
      filters: { id: batch.map((x) => x.variantId) },
    });
    const itemIds = (data as unknown as { inventory_items?: { inventory_item_id: string }[] }[])
      .flatMap((v) => v.inventory_items ?? [])
      .map((i) => i.inventory_item_id);
    // Under the stock lock (issue 1622), as every write of a stock level.
    await withStockLock(container, itemIds, async () => {
      const levels = await inventory.listInventoryLevels(
        { inventory_item_id: itemIds, location_id: locationId },
        { take: null },
      );
      const missing = itemIds.filter((id) => !levels.some((l) => l.inventory_item_id === id));
      if (missing.length) {
        await createInventoryLevelsWorkflow(container).run({
          input: {
            inventory_levels: missing.map((inventory_item_id) => ({
              inventory_item_id,
              location_id: locationId,
              stocked_quantity: 0,
            })),
          },
        });
      }
    });
  }

  // 7. Brand links (only where the product has none: a brand changed in the admin is kept).
  for (const batch of chunks(all.filter((x) => x.p.brand))) {
    const { data } = await query.graph({
      entity: "product",
      fields: ["id", "brand.id"],
      filters: { id: batch.map((x) => x.id) },
    });
    const linked = new Set(
      (data as unknown as { id: string; brand?: { id: string } | null }[])
        .filter((d) => d.brand)
        .map((d) => d.id),
    );
    const toLink = batch.filter((x) => !linked.has(x.id));
    if (toLink.length) {
      await link.create(
        toLink.map((x) => ({
          [Modules.PRODUCT]: { product_id: x.id },
          [BRAND_MODULE]: { brand_id: brandId.get(x.p.brand!.handle)! },
        })),
      );
    }
  }

  // 8. Typed attribute values, as planned in step 5c.
  const attributeId = new Map(
    (await attributes.listAttributes({}, { select: ["id", "key"], take: null })).map((a) => [
      a.key,
      a.id,
    ]),
  );
  for (const batch of chunks(newValues, 500)) {
    await attributes.createProductAttributeValues(
      batch.map(({ p, key, value }) => ({
        product_id: existing.get(p.external_id)!.id,
        attribute_id: attributeId.get(key)!,
        ...value,
      })),
    );
  }
  for (const batch of chunks(changedValues, 500)) {
    await attributes.updateProductAttributeValues(batch);
  }

  // 9. Cost (role-protected) and price info (call for price; no card price at launch), as
  //    planned in step 5d.
  for (const { newCosts, changedCosts, costBy, newInfos, changedInfos, infoBy } of pricePlans) {
    if (newCosts.length) {
      await pricing.createVariantCosts(
        newCosts.map((x) => ({
          variant_id: x.variantId,
          cost_amount: Math.round(x.p.prices.cost!),
          source: "erp_import" as const,
        })),
      );
    }
    if (changedCosts.length) {
      await pricing.updateVariantCosts(
        changedCosts.map((x) => ({
          id: costBy.get(x.variantId)!.id,
          cost_amount: Math.round(x.p.prices.cost!),
          source: "erp_import" as const,
        })),
      );
    }
    // Audit cost changes on products that already existed (first-time costs of new products
    // are part of the import itself, reported in the import report).
    for (const x of [...changedCosts, ...newCosts.filter((n) => !creates.includes(n.p))]) {
      const old = costBy.get(x.variantId);
      await recordAudit(container, {
        ...SYSTEM_IMPORT,
        action: "cost.update",
        entity_type: "product_variant",
        entity_id: x.variantId,
        before: old ? { cost_amount: Number(old.cost_amount) } : null,
        after: { cost_amount: Math.round(x.p.prices.cost!) },
      });
    }

    if (newInfos.length) {
      await pricing.createVariantPriceInfos(
        newInfos.map((x) => ({
          variant_id: x.variantId,
          call_for_price: x.p.call_for_price,
          card_amount: null,
          price_updated_at: now,
        })),
      );
    }
    if (changedInfos.length) {
      await pricing.updateVariantPriceInfos(
        changedInfos.map((x) => ({
          id: infoBy.get(x.variantId)!.id,
          call_for_price: x.p.call_for_price,
          price_updated_at: now,
        })),
      );
      // Under the action a staff change of it has (workflows/pricing/update-variant-price-info.ts).
      for (const x of changedInfos) {
        await recordAudit(container, {
          ...SYSTEM_IMPORT,
          action: "price.update",
          entity_type: "product_variant",
          entity_id: x.variantId,
          before: { call_for_price: !x.p.call_for_price },
          after: { call_for_price: x.p.call_for_price },
        });
      }
    }
  }

  // 10. Publish: the new products, and the drafts step 5 promotes.
  for (const ids of chunks(toPublish)) {
    await updateProductsWorkflow(container).run({
      input: {
        selector: { id: ids },
        update: {
          status: ProductStatus.PUBLISHED,
          metadata: { import_status: ProductStatus.PUBLISHED },
        },
      },
    });
  }

  return { dryRun, counts, rows, attributeOptions };
}

/** A spec value as the report shows it; the order of a list says nothing. */
const specText = (v: { [K in keyof TypedValue]: unknown }) =>
  Array.isArray(v.value_list)
    ? [...v.value_list].sort().join("/")
    : String(v.value_text ?? v.value_bool ?? Number(v.value_number));

/** The report as CSV (one row per product). */
export function reportCsv(rows: ImportReportRow[]): string {
  const cell = (v: string | number) => {
    const s = String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return (
    [
      "erp_id,handle,action,status,erp_name,needs_check,research_confidence,notes",
      ...rows.map((r) =>
        [
          r.erp_id,
          r.handle,
          r.action,
          r.status,
          r.erp_name,
          String(r.needs_check),
          r.research_confidence,
          r.notes,
        ]
          .map(cell)
          .join(","),
      ),
    ].join("\n") + "\n"
  );
}
