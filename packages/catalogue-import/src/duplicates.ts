// Published products that share a model number (issue 73): a report warning, nothing more. The
// handle check (`possible_duplicate`) misses them when the two names differ.
import type { MergedProduct } from "./merge.ts";
import { compactForm } from "./text.ts";

const NUMBER = String.raw`(\d+(?:\.\d+)?)\s?`;
/** What a name can state that makes two products with one model number different products. */
const STATED: [string, RegExp][] = [
  ["capacity", new RegExp(`${NUMBER}(TB|GB|MB)\\b`, "g")],
  ["length", new RegExp(`${NUMBER}(M|MTR|METER|METRE|FT|FEET|YARD|YDS?)\\b`, "g")],
  ["lens", new RegExp(`${NUMBER}(MM)\\b`, "g")],
  ["resolution", new RegExp(`${NUMBER}(MP)\\b`, "g")],
  ["channels, lines or ports", /(\d+)\s?[- ]?(CH|CHANNEL|PORTS?|WAY|GANG|U|LINES?)\b/g],
  ["pack", /(\d+)\s?(PCS|PC|PACK|PAIR|SET)\b/g],
  ["power", new RegExp(`${NUMBER}(W|WATT|VA|KVA|AH|V|A|AMP)\\b`, "g")],
  ["size", new RegExp(`${NUMBER}(INCH|"|'')`, "g")],
  ["colour", /\b()(BLACK|WHITE|BLUE|RED|GREEN|GREY|GRAY|SILVER|GOLD|YELLOW|ORANGE|PINK)\b/g],
  ["shape", /\b()(DOME|BULLET|TURRET|PTZ|EYEBALL)\b/g],
];
/** One spelling per unit, so "5 METER" and "5M" are the same length. */
const UNIT: Record<string, string> = {
  CHANNEL: "CH",
  PORTS: "PORT",
  LINES: "LINE",
  METER: "M",
  METRE: "M",
  MTR: "M",
  FEET: "FT",
  WATT: "W",
  AMP: "A",
  PC: "PCS",
  GRAY: "GREY",
};

function stated(p: MergedProduct): Map<string, string> {
  let name = p.erp_name.toUpperCase();
  // The model number itself states nothing: the "8CH" of "NK2-8CH" is not a channel count.
  if (p.model_number) name = name.split(p.model_number.toUpperCase()).join(" ");
  const out = new Map<string, string>();
  for (const [what, pattern] of STATED) {
    const values = [...name.matchAll(pattern)].map(
      ([, n, unit]) => `${n ? Number(n) : ""}${UNIT[unit!] ?? unit}`,
    );
    if (values.length) out.set(what, [...new Set(values)].sort().join("/"));
  }
  return out;
}

/**
 * Why two products with one model number are variants, not duplicates: a capacity, length, colour,
 * line or port count (and the like) that **both** ERP names state and that differs, or two brands.
 * Empty = nothing tells them apart.
 */
export function statedDifferences(a: MergedProduct, b: MergedProduct): string[] {
  const x = stated(a);
  const y = stated(b);
  const out = [...x]
    .filter(([what, value]) => y.has(what) && y.get(what) !== value)
    .map(([what, value]) => `${what}: ${value} vs ${y.get(what)}`);
  if (a.brand && b.brand && a.brand.name !== b.brand.name)
    out.push(`brand: ${a.brand.name} vs ${b.brand.name}`);
  return out;
}

export type ModelPair = { model: string; a: MergedProduct; b: MergedProduct; differs: string[] };

/**
 * Every pair of published products whose model numbers are equal without case, spaces and
 * punctuation (4 characters or more: shorter codes are not model numbers), lower ERP id first.
 */
export function sameModelPairs(products: MergedProduct[]): ModelPair[] {
  const groups = new Map<string, MergedProduct[]>();
  for (const p of products) {
    const model = compactForm(p.model_number ?? "");
    if (p.published && model.length >= 4) groups.set(model, [...(groups.get(model) ?? []), p]);
  }
  return [...groups].flatMap(([model, group]) => {
    const sorted = [...group].sort((a, b) => a.erp_id - b.erp_id);
    return sorted.flatMap((a, i) =>
      sorted.slice(i + 1).map((b) => ({ model, a, b, differs: statedDifferences(a, b) })),
    );
  });
}
