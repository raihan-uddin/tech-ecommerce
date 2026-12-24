import { DEFAULT_ROLES } from "@technova/permissions";
import { parseFeatures, parseKeySpecs } from "./copy.ts";
import { internalWording } from "./internal-wording.ts";
import { safetyWording } from "./safety-wording.ts";

/**
 * Draft product copy awaiting staff approval (`clients/<id>/import/copy-drafts.csv`, #76, #77).
 * The import and the loader ignore this file. Only `copy-approve` (copy-approve.ts) reads it, and
 * only the rows staff marked approved. These checks keep the sheet honest (sourced, no prices or
 * promises, an approval that says when and by whom) and its text the shop's own.
 */
export const DRAFT_COLUMNS = [
  "erp_id",
  "brand",
  "model_number",
  "short_description",
  "key_specs",
  "features",
  "best_for",
  "cons",
  "in_box",
  "summary_bn",
  "source_url",
  "retrieved_on",
  "status",
  "approved",
  "approved_by",
] as const;

/** The Bangla summary's limit on the product page (`summary_bn`, packages/clients content.ts). */
export const SUMMARY_BN_MAX = 600;

/**
 * Prices, price claims (cheap, low-cost, affordable, budget; a "PoE budget" is a spec), warranty
 * promises and claims nobody can check have no place in a draft.
 */
const UNBACKED =
  /৳|\bTk\.?\b|\bBDT\b|\btaka\b|\bprice[sd]?\b|দাম|warrant|guarantee|ওয়ারেন্টি|গ্যারান্টি|\bbest\b|\bcheap\w*|\blow[- ]cost\b|\baffordab\w*|(?<!\b(?:PoE|power) )\bbudget\b|\bunbeatable\b|\bworld[- ]class\b|\bperfect\b|\bultimate\b|\bamazing\b|\bnumber one\b|সেরা/i;

const hostOf = (url: string) => {
  try {
    const u = new URL(url);
    return u.protocol === "https:" ? u.hostname.toLowerCase() : null;
  } catch {
    return null;
  }
};

const isDate = (s: string) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(s);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
};

/**
 * Staff role keys (packages/permissions). An approver is given by role only: the sheet is in git,
 * and initials cannot be told from a short name (ALI, RAJU).
 */
const ROLES = Object.keys(DEFAULT_ROLES);
const isApprover = (s: string) => ROLES.includes(s);

/**
 * Everything wrong with one row; an empty list means a `draft` row may go to the reviewer and an
 * `approved` row may go to the shop.
 */
export function draftRowProblems(
  row: Record<string, string>,
  erpIds: Set<number>,
  neverFetchHosts: string[] = [],
): string[] {
  const problems: string[] = [];
  const id = Number(row.erp_id);
  if (!Number.isInteger(id) || !erpIds.has(id)) problems.push(`ERP id "${row.erp_id}" is unknown`);
  const approved = row.approved ?? "";
  const by = row.approved_by ?? "";
  if (row.status === "draft") {
    if (approved !== "") problems.push(`"approved" must be empty in a draft`);
    if (by !== "") problems.push(`"approved_by" must be empty in a draft`);
  } else if (row.status === "approved") {
    if (!isDate(approved)) problems.push(`"approved" must be the approval date (YYYY-MM-DD)`);
    if (!isApprover(by))
      problems.push(
        `"approved_by" must be the approver's staff role (${ROLES.join(", ")}), never a name or initials`,
      );
  } else problems.push(`status must be "draft" or "approved"`);
  if (!isDate(row.retrieved_on ?? "")) problems.push("retrieved_on is no date");
  const host = hostOf(row.source_url ?? "");
  if (!host) problems.push("source_url must be an https URL");
  else if (neverFetchHosts.some((h) => host === h || host.endsWith(`.${h}`)))
    problems.push(`source_url is on a never-fetch host (${host})`);
  if (!row.short_description?.trim()) problems.push("short_description is empty");
  const bn = row.summary_bn ?? "";
  if (!bn.trim()) problems.push("summary_bn is empty");
  if (bn.length > SUMMARY_BN_MAX) problems.push(`summary_bn is over ${SUMMARY_BN_MAX} characters`);
  if (!/[\u0980-\u09FF]/.test(bn)) problems.push("summary_bn has no Bangla text");
  if (/[০-৯]/.test(bn)) problems.push("summary_bn has Bangla digits (glossary: Latin digits)");
  if (bn !== bn.normalize("NFC")) problems.push("summary_bn is not NFC");
  try {
    parseKeySpecs(row.key_specs ?? "", "key_specs");
  } catch (e) {
    problems.push((e as Error).message);
  }
  if (!parseFeatures(row.features ?? "").length) problems.push("features is empty");
  for (const field of [
    "short_description",
    "key_specs",
    "features",
    "best_for",
    "cons",
    "in_box",
    "summary_bn",
  ]) {
    const text = row[field] ?? "";
    const internal = internalWording(text);
    if (internal) problems.push(`${field} has internal wording ("${internal}")`);
    const promise = safetyWording(text);
    if (promise) problems.push(`${field} has a safety promise ("${promise}")`);
    const unbacked = UNBACKED.exec(text)?.[0];
    if (unbacked) problems.push(`${field} has a price, warranty or unbacked claim ("${unbacked}")`);
  }
  return problems;
}

const words = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}.\s]/gu, " ")
    .replace(/\.(?!\d)/g, " ")
    .split(/\s+/)
    .filter(Boolean);

const sentences = (text: string) =>
  text
    .split(/(?<=[.!?।])\s+/)
    .map((s) => words(s).join(" "))
    .filter((s) => s.split(" ").length >= 4);

const fiveGrams = (text: string) => {
  const w = words(text);
  const out = new Set<string>();
  for (let i = 0; i + 5 <= w.length; i++) out.add(w.slice(i, i + 5).join(" "));
  return out;
};

/**
 * How much of `text` repeats `other` (the same product's text in another shop): the number of
 * whole sentences they share (four words or more, case and punctuation ignored) and the share of
 * `text`'s distinct five-word sequences that also occur in `other` (0 to 1).
 */
export function textOverlap(
  text: string,
  other: string,
): { sharedSentences: number; fiveGramShare: number } {
  const theirs = new Set(sentences(other));
  const mine = fiveGrams(text);
  const their5 = fiveGrams(other);
  const hits = [...mine].filter((g) => their5.has(g)).length;
  return {
    sharedSentences: sentences(text).filter((s) => theirs.has(s)).length,
    fiveGramShare: mine.size ? hits / mine.size : 0,
  };
}

/** Above this share of repeated five-word sequences a draft is not the shop's own text (owner, 24 Dec 2026). */
export const MAX_FIVE_GRAM_SHARE = 0.3;

/**
 * Why a description is not the shop's own text: what it repeats of each other shop's `copy.csv`
 * row for the same ERP id (`others`). Empty when it shares no sentence and stays under the limit.
 */
export function wordingProblems(
  row: Record<string, string>,
  others: Record<string, string>[],
): string[] {
  return others
    .filter((o) => o.erp_id === row.erp_id)
    .map((o) => textOverlap(row.short_description ?? "", o.short_description ?? ""))
    .filter((o) => o.sharedSentences > 0 || o.fiveGramShare > MAX_FIVE_GRAM_SHARE)
    .map(
      (o) =>
        `short_description repeats another shop's text for this product (${o.sharedSentences} shared sentence(s), ${Math.round(o.fiveGramShare * 100)}% of its five-word sequences; limit 0 and ${MAX_FIVE_GRAM_SHARE * 100}%)`,
    );
}
