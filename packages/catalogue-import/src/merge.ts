import { builderNumberAllowed } from "@technova/clients/builder";
import type { AttributeFixes } from "./attribute-fixes.ts";
import { canonicalBrand, detectBrand, type Brand } from "./brand.ts";
import {
  categoryPath,
  resolveCategory,
  type CategoryConfig,
  type CategoryResult,
} from "./category.ts";
import type { OwnCopy } from "./copy.ts";
import type { SnapshotProduct } from "./extract.ts";
import type { ProductOverride } from "./overrides.ts";
import { isBlockedHost } from "./photos.ts";
import { assignHandles } from "./slug.ts";
import {
  compactForm,
  displayName,
  hasTypeWord,
  slugify,
  tidyName,
  type NameBrand,
} from "./text.ts";

/** One row of catalogue_researched.json (RESEARCH_BRIEF.md output schema). */
export type Research = {
  id: number;
  brand: string;
  model_number: string | null;
  name: string;
  category: string;
  subcategory: string;
  short_description: string;
  key_specs: Record<string, string>;
  features: string[];
  image_url: string | null;
  source_url: string | null;
  confidence: "high" | "medium" | "low";
  discontinued: boolean;
  notes: string;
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
  /** cash = ERP cash price rounded up to whole taka; cash_erp = the ERP value as read. */
  prices: SnapshotProduct["prices"] & { cash_erp: number | null };
  /** variant_price_info.call_for_price: no cash price, otherwise sellable (owner, 3 Dec). */
  call_for_price: boolean;
  /**
   * Product metadata for the import: `unit`/`sell_by_length` for per-metre items; `needs_photo`
   * (no photo file of ours: placeholder shown) and `seo_noindex` (no photo or no checked copy) for
   * published products.
   */
  metadata: {
    unit?: "m";
    sell_by_length?: true;
    needs_photo?: true;
    seo_noindex?: true;
    /** Research or owner: the maker discontinued it. Still sold while the shop has stock (lead, 3 Dec). */
    manufacturer_discontinued?: true;
  };
  /** Months (ERP days converted, see warrantyMonths). */
  warranty: number | null;
  /** Absent, like `prices.cost`, in a shared catalogue (extract.ts `withoutCostAndStock`). */
  stock?: SnapshotProduct["stock"];
  sold_120d: number;
  content: {
    short_description: string;
    key_specs: Record<string, string>;
    features: string[];
    source_url: string | null;
  } | null;
  /**
   * The text above is this shop's own approved copy (copy.csv), not the shared catalogue's. Set
   * only for a shop with `ownCopy` (import.json); there, a product without it is noindex.
   */
  own_copy?: true;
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
  /**
   * Launch gate (#66, owner rule 3 Dec): `published` and `call_for_price` go live; `draft` lacks a
   * leaf category, a name, or a brand/real model number; `discontinued` and `excluded` never go live.
   */
  status: "published" | "call_for_price" | "draft" | "excluded";
  published: boolean;
  /** Published with a photo we hold (`photo.local`) and checked research copy: indexable. */
  indexed: boolean;
  /** Why a draft is not published (empty otherwise). */
  draft_reasons: string[];
  /** ERP code with a likely letter-O-for-zero typo, and the suggested code (fixed in admin). */
  code_typo: { erp: string; suggested: string } | null;
  flags: string[];
  conflicts: Conflict[];
};

/** Client rules from import.json (owner decisions). */
export type StorePolicy = {
  /** ERP categories that never go to the store (e.g. rental services). */
  excludeErpCategories: string[];
  /** Decimal-priced items whose name matches are sold per metre. */
  metreName: RegExp;
  /**
   * Whole-taka items are also sold per metre when the name matches and the amount is under
   * `below` (import.json `metreWholeAmount`): a per-metre rate the ERP happened to hold without
   * decimals. A box or a finished lead never costs that little (issue 840).
   */
  metreWhole?: { name: RegExp; below: number };
  /** Matches the letter O that staff typed for a zero in a model code. */
  codeTypo: RegExp | null;
  /** SKU for a row with an empty ERP code: prefix + ERP id. */
  skuFallbackPrefix: string;
  /**
   * Placeholder SKUs under another prefix (import.json `skuPrefix`: old prefix → new prefix),
   * for a shop that sells another shop's catalogue. A real model code is never changed.
   */
  skuPrefix?: Record<string, string>;
  /** Launch gate flag (#66): also require a photo to publish. Owner rule 3 Dec: false. */
  publishRequiresPhoto: boolean;
  /**
   * The owner approved the researched copy (import.json `copyApproved`): a description from
   * low-confidence research no longer makes a published product noindex. Names, specs and
   * manufacturer images from low-confidence research stay untrusted.
   */
  copyApproved?: boolean;
  /**
   * This shop writes its own copy (import.json `ownCopy`, owner 12 Dec 2026: a shop selling
   * another shop's catalogue in its own words). Only a product with a copy.csv row counts as checked copy;
   * the shared catalogue's `copyApproved` and research confidence do not.
   */
  ownCopy?: boolean;
  /**
   * Hosts we never fetch from (import.json `neverFetchHosts` + hosts logged as blocked). A
   * manufacturer image there can never be hosted by us, so it is not a photo (owner, 3 Dec).
   */
  blockedImageHosts?: Set<string>;
  /**
   * Attributes that make no sense in a category (import.json `attributesNotFor`): category handle
   * → attribute keys dropped for it and everything under it, e.g. a resolution on a switch (#775).
   */
  attributesNotFor?: Record<string, string[]>;
  /**
   * Attribute values a category implies (import.json `attributesByCategory`): category handle →
   * { key: value }, e.g. `wifi-camera` → `{ connection: "wifi" }` (#1350). Set only where the sheet
   * has no value; a reviewed fix still wins. Values follow TEXT_ATTR_FORMATS.
   */
  attributesByCategory?: Record<string, Record<string, string>>;
  /**
   * Product type per category (import.json `nameTypes`, issue 765): appended to a name from the
   * ERP that does not say what the product is ("Dahua DH-HAC-HDW1200RP" → "… HD Analog Camera").
   * The nearest category on the product's path wins.
   */
  nameTypes?: Record<string, string>;
};

/** Flags that mark a product as needing a human check (`needs_check`); they no longer block publishing. */
export const BLOCKING_FLAGS = new Set([
  "not_researched",
  "research_low_confidence",
  "missing_cash_price",
  "brand_unknown",
  "category_not_leaf",
  "missing_name",
]);

export const NUMBER_ATTRS = [
  "resolution_mp",
  "channels",
  "poe_ports",
  "poe_budget_w",
  "uplink_ports",
  "uplink_speed_mbps",
  "hdd_bays",
  "max_hdd_tb",
  "bitrate_mbps_est",
  "storage_tb",
];
/** Number attributes with a fixed set of values (issue 1518): the shared builder rule. */
export const numberAllowed = builderNumberAllowed;

/** Text attributes a reviewed fix may set, with the one format the category filters use. */
export const TEXT_ATTR_FORMATS: Record<string, RegExp> = {
  lens: /^\d+(\.\d*[1-9])?(-\d+(\.\d*[1-9])?)? mm$/,
  ip_rating: /^IP\d{2}$/,
  /** Builder attribute (#548): a reviewed fix may set the signal type when the research sheet has none. */
  signal: /^(?:ip|hd_analog|hybrid)$/,
  /** Builder attribute (#548): from the maker page or an explicit IP65+ rating, never from the shape. */
  indoor_outdoor: /^(?:indoor|outdoor|both)$/,
  /** Builder attribute (#1350): how an IP camera connects: PoE cable, Wi-Fi or 4G. */
  connection: /^(?:poe|wifi|4g)$/,
  /**
   * Power inputs (#1350), one or more joined by "/": the builder adds a 12 V adapter only when
   * `12v` is among them (or the data says nothing), e.g. `solar/battery` gets none.
   */
  power: /^(?:12v|poe|ac|solar|battery|usb_5v)(?:\/(?:12v|poe|ac|solar|battery|usb_5v))*$/,
  /** Door access (issue 606), from the maker's datasheet only (issue 1773). */
  door_part: /^(?:exit_button|lock|bracket|power_supply|backup_battery)$/,
  lock_fail_mode: /^(?:fail_safe|fail_secure)$/,
  bracket_type: /^(?:u|l|z|zl)$/,
  terminal_functions: /^(?:access|attendance|access\/attendance)$/,
};
/** Yes/no attributes a reviewed fix may set (`true` / `false`). */
export const BOOLEAN_FIX_ATTRS: readonly string[] = ["hdd_surveillance", "door_relay"];
const SIGNALS: Record<string, string> = { ip: "ip", "hd analog": "hd_analog", hybrid: "hybrid" };
/** Power inputs in the one order the merged file writes them, and other spellings the sheet may use. */
const POWER_INPUTS = ["12v", "poe", "ac", "solar", "battery", "usb_5v"];
const POWER_SPELLINGS: Record<string, string> = { "12vdc": "12v", dc12v: "12v", usb5v: "usb_5v" };

/**
 * A sheet's power value as the `power` format above: "PoE/12V", "12V/PoE" and "poe + 12v" are all
 * `12v/poe`. The store keeps it as a list (the loader splits it), so such a product matches the
 * PoE filter and the 12 V filter. One input we do not know makes the whole value unknown.
 */
function parsePower(raw: string): { value: string | null; unknown: string[] } {
  const inputs = raw
    .toLowerCase()
    .split(/[/,+]/)
    .map((v) => v.replace(/\s+/g, ""))
    .filter(Boolean)
    .map((v) => POWER_SPELLINGS[v] ?? v);
  const unknown = [...new Set(inputs.filter((v) => !POWER_INPUTS.includes(v)))];
  const value = POWER_INPUTS.filter((v) => inputs.includes(v)).join("/");
  return { value: unknown.length || !value ? null : value, unknown };
}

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
    if (Number.isFinite(n) && numberAllowed(key, n)) values[key] = n;
    else flags.push(`attribute_unparsed:${key}`);
  }
  const audio = get("audio").toLowerCase();
  if (audio === "yes") values.audio = true;
  else if (audio === "no") values.audio = false;
  else if (audio) flags.push("attribute_unparsed:audio");
  if (get("ip_rating")) values.ip_rating = get("ip_rating");
  // "4.0 mm" and "4 mm" are one filter value (#759): drop a zero-only decimal part.
  if (get("lens")) values.lens = get("lens").replace(/(\d)\.0+(?!\d)/g, "$1");
  if (get("power")) {
    const power = parsePower(get("power"));
    if (power.value) values.power = power.value;
    // Each unknown input is named, so the report can list it (never guessed, never half-stored).
    else flags.push("attribute_unparsed:power", ...power.unknown.map((v) => `power_unknown:${v}`));
  }
  if (get("needs_check").toLowerCase() === "yes") flags.push("attributes_need_check");
  return { values, flags };
}

/** Warranty periods accepted as months; ERP values in days that map to months (lead, 3 Dec). */
const WARRANTY_MONTHS = new Set([6, 12, 18, 24, 36, 48, 60]);
const WARRANTY_DAYS: Record<number, number> = { 365: 12, 730: 24 };

/**
 * ERP warranty in months (lead, 3 Dec). Only the usual periods are accepted as months, and 365/730
 * as days; anything else (for example a day-style 7, 15 or 30) is unclear: no warranty shown, and
 * the product is listed in the report for the shop to check.
 */
export function warrantyMonths(value: number | null): { months: number | null; unclear: boolean } {
  if (value === null) return { months: null, unclear: false };
  if (WARRANTY_MONTHS.has(value)) return { months: value, unclear: false };
  const fromDays = WARRANTY_DAYS[value];
  if (fromDays !== undefined) return { months: fromDays, unclear: false };
  return { months: null, unclear: true };
}

/** Hostname of an http(s) URL, or null when it cannot be parsed or is not a web URL. */
function hostOf(url: string): string | null {
  try {
    const u = new URL(url);
    // Only web image links count: javascript:, data: and the like are invalid.
    return (u.protocol === "http:" || u.protocol === "https:") && u.hostname ? u.hostname : null;
  } catch {
    return null;
  }
}

/** `sku` with the first matching prefix of `map` replaced (import.json `skuPrefix`). */
export function mapSkuPrefix(sku: string, map: Record<string, string> = {}): string {
  const from = Object.keys(map).find((prefix) => sku.startsWith(prefix));
  return from === undefined ? sku : `${map[from]}${sku.slice(from.length)}`;
}

/** Same model when one compact form contains the other (`LC3100B` vs `CAB-LC3100B-IN`). */
export function sameModel(a: string, b: string): boolean {
  const x = compactForm(a);
  const y = compactForm(b);
  return x !== "" && y !== "" && (x.includes(y) || y.includes(x));
}

/** The ERP code when it is a usable model code: not a placeholder and not suspect (spaces). */
function realCodeOf(p: SnapshotProduct): string | null {
  return !p.code_is_placeholder && !p.flags.includes("code_suspect") ? p.code : null;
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
  policy: StorePolicy;
  /** Product-owner overrides by ERP id (overrides.csv); they win over ERP and research. */
  overrides?: Map<number, ProductOverride>;
  /** Reviewed attribute corrections by ERP id (attribute-fixes.csv); they win over the sheet. */
  attributeFixes?: AttributeFixes;
  /** This shop's own approved text by ERP id (copy.csv); it wins over research and overrides. */
  ownCopy?: Map<number, OwnCopy>;
};

/**
 * Merge research and attribute values onto ERP rows (#62).
 * ERP wins for prices, codes, cost and stock. Research wins for copy and specs; for name, brand,
 * model number and category only when its confidence is high or medium. Handles are assigned later.
 */
export function mergeProduct(
  p: SnapshotProduct,
  inputs: Omit<
    MergeInputs,
    "products" | "research" | "attributes" | "overrides" | "attributeFixes" | "ownCopy"
  > & {
    research: Research | undefined;
    attributes: Record<string, string> | undefined;
    override?: ProductOverride | undefined;
    attributeFix?: Record<string, number | string | boolean | null> | undefined;
    copy?: OwnCopy | undefined;
  },
): Omit<MergedProduct, "handle"> {
  const r = inputs.research;
  const trusted = !!r && (r.confidence === "high" || r.confidence === "medium");
  // missing_name is re-checked below: trusted research can supply the name.
  const flags = p.flags.filter(
    (f) => f !== "code_placeholder" && f !== "code_suspect" && f !== "missing_name",
  );
  const conflicts: Conflict[] = [];
  const o = inputs.override ?? {};
  for (const field of Object.keys(o)) flags.push(`override_${field}`);
  // An owner-corrected model code replaces the ERP code everywhere except the SKU.
  const realCode = o.model_number ?? realCodeOf(p);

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
  const modelNumber = o.model_number ?? (trusted ? researchModel : null) ?? realCode;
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
  const category: CategoryResult = o.category
    ? {
        handle: o.category,
        path: categoryPath(inputs.categories, o.category),
        source: "override",
        is_leaf: true,
      }
    : resolveCategory(inputs.categories, {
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

  // Attributes
  let attributes: Record<string, AttributeValue> = {};
  if (inputs.attributes) {
    const parsed = parseAttributes(inputs.attributes);
    attributes = parsed.values;
    flags.push(...parsed.flags);
  }
  // A sheet value that cannot belong to this category (a resolution on a switch) is dropped.
  for (const handle of category.path.split("/")) {
    for (const key of inputs.policy.attributesNotFor?.[handle] ?? []) {
      if (key in attributes) {
        delete attributes[key];
        flags.push(`attribute_not_for_category:${key}`);
      }
    }
  }
  // What the category implies, where the sheet says nothing (#1350: Wi-Fi and 4G cameras).
  for (const handle of category.path.split("/")) {
    for (const [key, value] of Object.entries(inputs.policy.attributesByCategory?.[handle] ?? {})) {
      if (!(key in attributes)) {
        attributes[key] = value;
        flags.push(`attribute_from_category:${key}`);
      }
    }
  }
  // Reviewed corrections win over the sheet: a number sets the value, null removes it.
  for (const [key, value] of Object.entries(inputs.attributeFix ?? {})) {
    if (value === null) delete attributes[key];
    else attributes[key] = value;
    flags.push(`attribute_fixed:${key}`);
  }

  // Photos: our own files first, then the manufacturer image (downloaded and hosted later, #65)
  let local: string | null = null;
  for (const { dir, files } of o.no_photo ? [] : inputs.photos) {
    const hit = files.find((f) => f.replace(/\.[^.]+$/, "") === String(p.erp_id));
    if (hit) {
      local = `${dir}/${hit}`;
      break;
    }
  }
  const manufacturerUrl = o.no_photo ? null : r?.image_url || null;
  // An unparseable URL is unusable (flagged), never a reason to stop the merge.
  const imageHost = manufacturerUrl ? hostOf(manufacturerUrl) : null;
  const imageUrlInvalid = !!manufacturerUrl && imageHost === null;
  const imageHostBlocked =
    !!imageHost &&
    !!inputs.policy.blockedImageHosts &&
    isBlockedHost(imageHost, inputs.policy.blockedImageHosts);
  const usableManufacturerUrl = imageHostBlocked || imageUrlInvalid ? null : manufacturerUrl;
  if (imageUrlInvalid) flags.push("manufacturer_image_url_invalid");
  if (imageHostBlocked && !local) flags.push("manufacturer_image_host_blocked");
  if (!local && !usableManufacturerUrl) flags.push("missing_photo");
  else if (!local && usableManufacturerUrl && !trusted) flags.push("photo_unverified");
  // A checked image we may fetch but do not hold yet: a source to download, not a photo (issue 75).
  else if (!local) flags.push("photo_source_known");

  // Prices: round decimals up to whole taka; decimal-priced cables are sold per metre (owner, 3 Dec)
  const cashErp = p.prices.cash;
  const cash = cashErp === null ? null : Math.ceil(cashErp);
  const metadata: MergedProduct["metadata"] = {};
  const whole = inputs.policy.metreWhole;
  if (cashErp !== null && cash !== cashErp) {
    if (inputs.policy.metreName.test(p.model_name)) {
      metadata.unit = "m";
      metadata.sell_by_length = true;
    } else flags.push("decimal_price_not_metre");
  } else if (cash !== null && whole && cash < whole.below && whole.name.test(p.model_name)) {
    metadata.unit = "m";
    metadata.sell_by_length = true;
  }

  // Letter-O-for-zero typos in ERP codes: listed for the shop to fix in the ERP; the store model
  // number is corrected only through an owner override (overrides.csv)
  const typo = inputs.policy.codeTypo;
  const codeTypo =
    typo && typo.test(p.code) ? { erp: p.code, suggested: p.code.replace(typo, "0") } : null;
  if (codeTypo) flags.push("code_o_for_zero");

  // The ERP name repeats the ERP code; show the corrected one.
  const erpName =
    o.model_number && p.code ? p.model_name.split(p.code).join(o.model_number) : p.model_name;
  // An owner name override wins over research and the ERP (issue 840). A name from the ERP gets
  // the shop's pattern (issue 765): brand first and spelled the canonical way, display case, and
  // the category's product type when the name does not say what the product is. The ERP name
  // stays in `erp_name` and the report.
  const known = brand ? inputs.brands.find((b) => b.name === brand!.name) : undefined;
  const nameBrand: NameBrand = brand ? { name: brand.name, aliases: known?.aliases ?? [] } : null;
  const shownErpName = (): string => {
    if (!erpName) return erpName;
    let shown = displayName(erpName, nameBrand);
    if (!hasTypeWord(shown)) {
      const type = category.path
        .split("/")
        .reverse()
        .map((h) => inputs.policy.nameTypes?.[h])
        .find(Boolean);
      if (type) shown = `${shown} ${type}`;
    }
    return shown;
  };
  // The owner's name is final apart from the same spelling pass (units, Cat 6, brand spelling).
  // This shop's approved name (copy.csv) wins over an override name.
  const own = inputs.copy;
  if (own) flags.push("own_copy");
  const name = tidyName(
    own?.name ?? o.name ?? ((trusted && r?.name.trim()) || shownErpName()),
    nameBrand,
  );
  if (!name) flags.push("missing_name");
  const discontinued = !!r?.discontinued || !!o.discontinued;
  // Discontinued by the maker is a flag, not a status: the shop sells its remaining stock. After the
  // go-live count, discontinued products with 0 stock are unpublished (stock.ts, lead 3 Dec).
  if (discontinued) {
    flags.push("discontinued");
    metadata.manufacturer_discontinued = true;
  }
  const warranty = warrantyMonths(p.warranty);
  if (warranty.unclear) flags.push("warranty_unclear");
  if (r && !trusted && Object.keys(r.key_specs).length > 0)
    flags.push("low_confidence_specs_dropped");
  const excluded =
    !!o.exclude || inputs.policy.excludeErpCategories.includes(p.erp_category.toUpperCase());
  if (excluded) flags.push("excluded_by_owner");
  const blocking = flags.filter((f) => BLOCKING_FLAGS.has(f));
  const needsCheck = blocking.length > 0 || flags.includes("attributes_need_check");
  // A photo is a file we hold (`photo.local`, what `media build` uploads). A manufacturer image
  // URL is only where one may come from: the store shows the placeholder until it is downloaded.
  const hasPhoto = !!local;
  // Launch gate (owner rule, 3 Dec): leaf category + name + (brand or real model number); a missing
  // price means call for price. A known or researched-generic brand counts as a brand.
  const draftReasons: string[] = [];
  if (!category.is_leaf) draftReasons.push("category_not_leaf");
  if (!name) draftReasons.push("missing_name");
  if (brandStatus === "unknown" && modelNumber === null) draftReasons.push("no_brand_or_model");
  if (inputs.policy.publishRequiresPhoto && !hasPhoto) draftReasons.push("missing_photo");
  const status: MergedProduct["status"] = excluded
    ? "excluded"
    : draftReasons.length > 0
      ? "draft"
      : cash === null || o.call_for_price
        ? "call_for_price"
        : "published";
  const published = status === "published" || status === "call_for_price";
  const checkedCopy = inputs.policy.ownCopy
    ? !!own
    : (trusted || !!inputs.policy.copyApproved) && !!r?.short_description;
  const indexed = published && hasPhoto && checkedCopy;
  if (published && !hasPhoto) metadata.needs_photo = true;
  if (published && !indexed) metadata.seo_noindex = true;

  const erpSku = p.code || `${inputs.policy.skuFallbackPrefix}${p.erp_id}`;
  return {
    erp_id: p.erp_id,
    external_id: String(p.erp_id),
    // Only a placeholder code takes the shop's own prefix: a real model code is the maker's.
    sku: p.code_is_placeholder ? mapSkuPrefix(erpSku, inputs.policy.skuPrefix) : erpSku,
    model_number: modelNumber,
    mpn: modelNumber,
    name,
    erp_name: p.model_name,
    brand,
    brand_status: brandStatus,
    category,
    prices: { ...p.prices, cash, cash_erp: cashErp },
    call_for_price: status === "call_for_price",
    metadata,
    warranty: warranty.months,
    ...(p.stock ? { stock: p.stock } : {}),
    sold_120d: p.sold_120d,
    content: own
      ? {
          short_description: own.short_description,
          key_specs: own.key_specs,
          features: own.features,
          source_url: r?.source_url ?? null,
        }
      : r
        ? {
            short_description: r.short_description,
            // Low confidence = inferred (RESEARCH_BRIEF.md): such specs never reach a page.
            key_specs: trusted ? r.key_specs : {},
            features: r.features,
            source_url: r.source_url,
          }
        : null,
    ...(own ? { own_copy: true as const } : {}),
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
      description:
        (own?.short_description ?? r?.short_description)
          ? truncate((own?.short_description ?? r!.short_description).trim(), 160)
          : null,
    },
    needs_check: needsCheck,
    status,
    published,
    indexed,
    draft_reasons: status === "draft" ? draftReasons : [],
    code_typo: codeTypo,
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
      override: inputs.overrides?.get(p.erp_id),
      attributeFix: inputs.attributeFixes?.get(p.erp_id),
      copy: inputs.ownCopy?.get(p.erp_id),
    }),
  );
  const realCodes = new Map(
    inputs.products.map((p) => [
      p.erp_id,
      inputs.overrides?.get(p.erp_id)?.model_number ?? realCodeOf(p),
    ]),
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
