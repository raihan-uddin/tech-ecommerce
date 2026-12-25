import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import type { OutOfStockListing } from "../stock-state";
import { BANGLA_NUMBER_SYNONYMS } from "./bangla";
import { banglaSynonyms } from "./bangla-terms";

/**
 * Common CCTV/IT terms customers type in English, Banglish and Bangla. Shared by every client;
 * a client can add its own in `clients/<id>/search/synonyms.json` (same shape: term → terms).
 */
export const DEFAULT_SYNONYMS: Record<string, string[]> = {
  cctv: ["cc camera", "cc tv", "security camera", "সিসি ক্যামেরা", "সিসিটিভি"],
  "cc camera": ["cctv"],
  "সিসি ক্যামেরা": ["cctv"],
  সিসিটিভি: ["cctv"],
  camera: ["cam", "ক্যামেরা"],
  ক্যামেরা: ["camera"],
  "ip camera": ["network camera", "ipc"],
  ipc: ["ip camera"],
  dvr: ["xvr", "ডিভিআর"],
  xvr: ["dvr"],
  ডিভিআর: ["dvr"],
  nvr: ["network video recorder", "এনভিআর"],
  এনভিআর: ["nvr"],
  hdd: ["hard disk", "hard drive", "হার্ডডিস্ক"],
  "hard disk": ["hdd"],
  হার্ডডিস্ক: ["hdd"],
  poe: ["power over ethernet"],
  "poe switch": ["poe hub"],
  ptz: ["speed dome"],
  bullet: ["bullet camera"],
  dome: ["dome camera"],
  "wifi camera": ["wireless camera", "wi-fi camera"],
  "wireless camera": ["wifi camera"],
  "access control": ["attendance machine", "biometric"],
  intercom: ["video door phone", "door phone"],
  smps: ["power supply", "psu"],
  "power supply": ["smps", "psu"],
  balun: ["video balun"],
  rack: ["server rack", "network rack"],
  "night vision": ["ir", "color vu", "colorvu", "full color"],
};

/** Default synonyms plus `clients/<CLIENT>/search/synonyms.json` when it exists. */
export function loadSynonyms(
  client = process.env.CLIENT,
  // clients/ next to @technova/clients (as its defaultClientsDir), in dev and in the image.
  root = path.resolve(path.dirname(require.resolve("@technova/clients")), "../../../clients"),
): Record<string, string[]> {
  const file = client && path.join(root, client, "search", "synonyms.json");
  if (!file || !existsSync(file)) return DEFAULT_SYNONYMS;
  const extra = JSON.parse(readFileSync(file, "utf8")) as Record<string, string[]>;
  const merged: Record<string, string[]> = { ...DEFAULT_SYNONYMS };
  for (const [k, v] of Object.entries(extra)) {
    merged[k] = [...new Set([...(merged[k] ?? []), ...v])];
  }
  return merged;
}

/**
 * Relevance first (exact model wins), then in stock before low before out of stock, then a product
 * with a photo and a price before one without. A `sort` from the caller applies right after word
 * matching. With the shop's `natural` listing order (issue 817) the stock step is left out, so
 * stock does not move products in the recommended order; `last` and `hide` keep it (search lists
 * sold-out products in both, last).
 */
export function rankingRules(outOfStock: OutOfStockListing = "last") {
  return [
    "words",
    "sort",
    "typo",
    "proximity",
    "attribute",
    "exactness",
    ...(outOfStock === "natural" ? [] : ["stock_rank:asc"]),
    "quality_rank:asc",
  ];
}

const BANGLA = /\p{Script=Bengali}/u;

/**
 * A term without Bangla letters gets no Bangla synonyms ("camera" does not search "ক্যামেরা"): the
 * product's English text answers it, and a word of a Bangla name must not move products in an
 * English search (issue 1714). Bangla terms keep their English synonyms.
 */
export function withoutBanglaForLatin(synonyms: Record<string, string[]>) {
  return Object.fromEntries(
    Object.entries(synonyms)
      .map(([k, v]) => [k, BANGLA.test(k) ? v : v.filter((x) => !BANGLA.test(x))] as const)
      .filter(([, v]) => v.length),
  );
}

/** Index settings (ADR 0007 §2). Facets and filters are the contract in modules-and-apis §2.1. */
export function indexSettings(synonyms = loadSynonyms(), outOfStock: OutOfStockListing = "last") {
  return {
    // The category first: a short query such as "cc" or "cct" means the CCTV cameras, not a
    // product whose model or title holds a word starting the same ("DS-1LN6UU/CCA", "CCTV
    // camera stand"). A model number still finds its product first, because its words match
    // that product only (search.spec: "relevance"). Then the brand, then the title. The Bangla
    // name comes last (issue 1714): its Bangla words only, which no English query reaches
    // (`banglaWords`, `withoutBanglaForLatin`), so it never changes an English search.
    // The shop's own product number (issue 2103) comes after the model: a model that looks like
    // a SKU still finds its own product first, and a SKU finds its product because only that
    // product has all its words.
    searchableAttributes: [
      "category_names_en",
      "category_names_bn",
      "model_number",
      "model_compact",
      "skus",
      "skus_compact",
      "brand",
      "title",
      "title_bn_words",
    ],
    filterableAttributes: [
      "brand_handle",
      "category_ids",
      "category_handles",
      "price",
      "call_for_price",
      "stock_state",
      "in_stock",
      "seo_noindex",
      "attrs", // every attrs.<key> (nested fields)
    ],
    // `in_stock` sorts buyable products (in and low stock) before out of stock for the price
    // and newest sorts; `stock_rank` is the three-step order of the recommended sort.
    sortableAttributes: ["price", "created_at", "stock_rank", "in_stock"],
    rankingRules: rankingRules(outOfStock),
    displayedAttributes: ["*"],
    typoTolerance: {
      enabled: true,
      disableOnNumbers: true, // 4MP must never match 8MP
      // A code is exact: "0189" is another product than "0188".
      disableOnAttributes: ["model_compact", "skus", "skus_compact"],
    },
    faceting: { maxValuesPerFacet: 100 },
    pagination: { maxTotalHits: 5000 },
    // Bangla numbers find Latin ones (৪ → 4), and Bangla spellings of English words and brands
    // find the English ones (issue 2104), so a Bangla query also reads the English titles.
    synonyms: withoutBanglaForLatin({
      ...BANGLA_NUMBER_SYNONYMS,
      ...banglaSynonyms(),
      ...synonyms,
    }),
  };
}
