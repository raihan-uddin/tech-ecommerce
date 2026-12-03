import { canonicalBrand, detectBrand, type Brand } from "./brand.ts";
import { resolveCategory, type CategoryConfig, type CategoryResult } from "./category.ts";
import type { SnapshotProduct } from "./extract.ts";
import { assignHandles } from "./slug.ts";
import { compactForm, slugify } from "./text.ts";

/** One row of catalogue_researched.json (RESEARCH_BRIEF.md output schema). */
export type Research = {
  id: number;
  brand: string;
  model_number: string;
  name: string;
  category: string;
  subcategory: string;
  short_description: string;
  key_specs: Record<string, string>;
  features: string[];
  image_url: string | null;
  source_url: string;
  confidence: "high" | "medium" | "low";
  discontinued: boolean;
  notes: string;
  erp_sell_price?: string;
};

export type AttributeValue = string | number | boolean;

export type Conflict = {
  field: "brand" | "model_number" | "category";
  erp: string;
  research: string;
};

export type MergedProduct = {
  erp_id: number;
  external_id: string;
  sku: string;
  model_number: string | null;
  mpn: string | null;
  handle: string;
  name: string;
  erp_name: string;
  brand: {
    name: string;
    handle: string;
    source: "research" | "erp_alias" | "erp_model_pattern";
  } | null;
  brand_status: "known" | "generic" | "unknown";
  category: CategoryResult;
  prices: SnapshotProduct["prices"];
  warranty: number | null;
  stock: SnapshotProduct["stock"];
  sold_120d: number;
  content: {
    short_description: string;
    key_specs: Record<string, string>;
    features: string[];
    source_url: string;
  } | null;
  research: {
    confidence: Research["confidence"];
    discontinued: boolean;
    notes: string;
    subcategory: string;
  } | null;
  attributes: Record<string, AttributeValue>;
  photo: { local: string | null; manufacturer_url: string | null; erp_image: string | null };
  seo: { title: string; description: string | null };
  needs_check: boolean;
  status: "ready" | "draft" | "discontinued";
  flags: string[];
  conflicts: Conflict[];
};

/** Flags that keep a product a draft until someone checks it (launch-range gate, #66). */
export const BLOCKING_FLAGS = new Set([
  "not_researched",
  "research_low_confidence",
  "missing_cash_price",
  "brand_unknown",
  "category_not_leaf",
  "missing_name",
]);

const NUMBER_ATTRS = [
  "resolution_mp",
  "channels",
  "poe_ports",
  "poe_budget_w",
  "hdd_bays",
  "max_hdd_tb",
  "bitrate_mbps_est",
];
const SIGNALS: Record<string, string> = { ip: "ip", "hd analog": "hd_analog", hybrid: "hybrid" };

/** Typed attribute values from one builder_attributes.csv row (ADR 0008 §5). Unparseable values are flagged, not guessed. */
export function parseAttributes(row: Record<string, string>): {
  values: Record<string, AttributeValue>;
  flags: string[];
} {
  const values: Record<string, AttributeValue> = {};
  const flags: string[] = [];
  const get = (k: string) => (row[k] ?? "").trim();
  const signal = get("signal (HD analog / IP)") || get("signal");
  if (signal) {
    const v = SIGNALS[signal.toLowerCase()];
    if (v) values.signal = v;
    else flags.push("attribute_unparsed:signal");
  }
  for (const key of NUMBER_ATTRS) {
    const raw = get(key);
    if (!raw) continue;
    const n = Number(raw);
    if (Number.isFinite(n)) values[key] = n;
    else flags.push(`attribute_unparsed:${key}`);
  }
  const audio = get("audio").toLowerCase();
  if (audio === "yes") values.audio = true;
  else if (audio === "no") values.audio = false;
  else if (audio) flags.push("attribute_unparsed:audio");
  for (const key of ["ip_rating", "lens"]) if (get(key)) values[key] = get(key);
  const power = get("power").toLowerCase();
  if (["12v", "poe", "ac"].includes(power)) values.power = power;
  else if (power) flags.push("attribute_unparsed:power");
  if (get("needs_check").toLowerCase() === "yes") flags.push("attributes_need_check");
  return { values, flags };
}

/** Same model when one compact form contains the other (`LC3100B` vs `CAB-LC3100B-IN`). */
export function sameModel(a: string, b: string): boolean {
  const x = compactForm(a);
  const y = compactForm(b);
  return x !== "" && y !== "" && (x.includes(y) || y.includes(x));
}

function truncate(text: string, max: number): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max - 1);
  return `${cut.slice(0, cut.lastIndexOf(" ") > 0 ? cut.lastIndexOf(" ") : cut.length)}…`;
}

export type MergeInputs = {
  products: SnapshotProduct[];
  research: Research[];
  attributes: Record<string, string>[];
  brands: Brand[];
  categories: CategoryConfig;
  /** File names available per photo folder, e.g. `{ "data/x/web": ["12.png"] }`. */
  photos: { dir: string; files: string[] }[];
};

/**
 * Merge research and attribute values onto ERP rows (#62).
 * ERP wins for prices, codes, cost and stock. Research wins for copy and specs; for name, brand,
 * model number and category only when its confidence is high or medium. Handles are assigned later.
 */
export function mergeProduct(
  p: SnapshotProduct,
  inputs: Omit<MergeInputs, "products" | "research" | "attributes"> & {
    research: Research | undefined;
    attributes: Record<string, string> | undefined;
  },
): Omit<MergedProduct, "handle"> {
  const r = inputs.research;
  const trusted = !!r && (r.confidence === "high" || r.confidence === "medium");
  const flags = p.flags.filter((f) => f !== "code_placeholder" && f !== "code_suspect");
  const conflicts: Conflict[] = [];
  const realCode = !p.code_is_placeholder && !p.flags.includes("code_suspect") ? p.code : null;

  if (!r) flags.push("not_researched");
  else if (!trusted) flags.push("research_low_confidence");

  // Brand
  const erpBrand = detectBrand(inputs.brands, p.model_name, p.code);
  let brand: MergedProduct["brand"] = erpBrand
    ? {
        name: erpBrand.name,
        handle: erpBrand.handle,
        source: erpBrand.via === "alias" ? "erp_alias" : "erp_model_pattern",
      }
    : null;
  let brandStatus: MergedProduct["brand_status"] = brand ? "known" : "unknown";
  if (r && trusted) {
    if (r.brand.trim().toLowerCase() === "generic") {
      if (erpBrand) conflicts.push({ field: "brand", erp: erpBrand.name, research: "Generic" });
      brand = null;
      brandStatus = "generic";
    } else {
      const canon = canonicalBrand(inputs.brands, r.brand);
      const name = canon?.name ?? r.brand.trim();
      if (!canon) flags.push("brand_not_in_list");
      if (erpBrand && erpBrand.name !== name)
        conflicts.push({ field: "brand", erp: erpBrand.name, research: name });
      brand = { name, handle: canon?.handle ?? slugify(name), source: "research" };
      brandStatus = "known";
    }
  } else if (r && erpBrand && r.brand.trim().toLowerCase() !== "generic") {
    const canon = canonicalBrand(inputs.brands, r.brand);
    if ((canon?.name ?? r.brand.trim()) !== erpBrand.name) {
      conflicts.push({
        field: "brand",
        erp: erpBrand.name,
        research: canon?.name ?? r.brand.trim(),
      });
    }
  }
  if (brandStatus === "unknown") flags.push("brand_unknown");

  // Model number (MPN). Placeholder and suspect ERP codes are never model numbers.
  const researchModel = r?.model_number?.trim() || null;
  const modelNumber = (trusted ? researchModel : null) ?? realCode;
  if (realCode && researchModel && !sameModel(realCode, researchModel)) {
    conflicts.push({ field: "model_number", erp: realCode, research: researchModel });
  }
  if (!modelNumber) flags.push("missing_model_number");

  // Category
  const text = `${p.model_name} ${p.code}`;
  const erpCategory = resolveCategory(inputs.categories, {
    erpCategory: p.erp_category,
    text,
    researchTrusted: false,
  });
  const category = resolveCategory(inputs.categories, {
    erpCategory: p.erp_category,
    text,
    researchCategory: r?.category,
    researchTrusted: trusted,
  });
  if (trusted && r && !inputs.categories.byResearch.has(r.category))
    flags.push("research_category_unmapped");
  // Only a real disagreement: an ERP side stuck on a top-level group is not a conflict.
  if (
    category.source === "research" &&
    erpCategory.is_leaf &&
    category.handle !== erpCategory.handle
  ) {
    conflicts.push({ field: "category", erp: erpCategory.path, research: category.path });
  }
  if (!category.is_leaf) flags.push("category_not_leaf");

  // Price drift since research (ERP wins; flag only)
  if (
    r?.erp_sell_price !== undefined &&
    p.prices.cash !== null &&
    Number(r.erp_sell_price) !== p.prices.cash
  ) {
    flags.push("price_changed_since_research");
  }

  // Attributes
  let attributes: Record<string, AttributeValue> = {};
  if (inputs.attributes) {
    const parsed = parseAttributes(inputs.attributes);
    attributes = parsed.values;
    flags.push(...parsed.flags);
  }

  // Photos: our own files first, then the manufacturer image (downloaded and hosted later, #65)
  let local: string | null = null;
  for (const { dir, files } of inputs.photos) {
    const hit = files.find((f) => f.replace(/\.[^.]+$/, "") === String(p.erp_id));
    if (hit) {
      local = `${dir}/${hit}`;
      break;
    }
  }
  const manufacturerUrl = r?.image_url || null;
  if (!local && !manufacturerUrl) flags.push("missing_photo");
  else if (!local && manufacturerUrl && !trusted) flags.push("photo_unverified");

  const name = trusted && r ? r.name.trim() : p.model_name;
  const discontinued = !!r?.discontinued;
  if (discontinued) flags.push("discontinued");
  const needsCheck = flags.some((f) => BLOCKING_FLAGS.has(f) || f === "attributes_need_check");
  const status: MergedProduct["status"] = discontinued
    ? "discontinued"
    : flags.some((f) => BLOCKING_FLAGS.has(f))
      ? "draft"
      : "ready";

  return {
    erp_id: p.erp_id,
    external_id: String(p.erp_id),
    sku: p.code,
    model_number: modelNumber,
    mpn: modelNumber,
    name,
    erp_name: p.model_name,
    brand,
    brand_status: brandStatus,
    category,
    prices: p.prices,
    warranty: p.warranty,
    stock: p.stock,
    sold_120d: p.sold_120d,
    content: r
      ? {
          short_description: r.short_description,
          key_specs: r.key_specs,
          features: r.features,
          source_url: r.source_url,
        }
      : null,
    research: r
      ? {
          confidence: r.confidence,
          discontinued: r.discontinued,
          notes: r.notes,
          subcategory: r.subcategory,
        }
      : null,
    attributes,
    photo: { local, manufacturer_url: manufacturerUrl, erp_image: p.erp_image },
    seo: {
      title: name,
      description: r?.short_description ? truncate(r.short_description.trim(), 160) : null,
    },
    needs_check: needsCheck,
    status,
    flags,
    conflicts,
  };
}

/** Merge every snapshot row, then assign unique handles (category handles win, #63). */
export function mergeCatalogue(inputs: MergeInputs): MergedProduct[] {
  const research = new Map(inputs.research.map((r) => [r.id, r]));
  const attributes = new Map(inputs.attributes.map((a) => [Number(a.id), a]));
  const merged = inputs.products.map((p) =>
    mergeProduct(p, {
      ...inputs,
      research: research.get(p.erp_id),
      attributes: attributes.get(p.erp_id),
    }),
  );
  const realCodes = new Map(
    inputs.products.map((p) => [p.erp_id, p.code_is_placeholder ? null : p.code]),
  );
  const handles = assignHandles(
    merged.map((m) => ({
      erp_id: m.erp_id,
      name: m.name,
      brandName: m.brand?.name ?? null,
      modelNumber: m.model_number,
      realCode: realCodes.get(m.erp_id) ?? null,
    })),
    inputs.categories.tree.keys(),
  );
  const baseCount = new Map<string, number>();
  for (const h of handles.values()) baseCount.set(h.base, (baseCount.get(h.base) ?? 0) + 1);
  return merged.map((m) => {
    const h = handles.get(m.erp_id)!;
    const flags = [...m.flags];
    if ((baseCount.get(h.base) ?? 0) > 1) flags.push("possible_duplicate");
    if (h.suffix !== "none") flags.push(`handle_suffix_${h.suffix}`);
    return { ...m, handle: h.handle, flags };
  });
}
