import { publicStaffName } from "./staff-name";

/**
 * Internal product fields: the loader's noindex reasons (#65), the status and text it last set, the
 * state of the text (#303), a product's own low-stock level (#817), and what earlier loader
 * versions wrote. A test names them all, and sorts every key the loader writes.
 */
export const PRIVATE_KEYS: readonly string[] = [
  "seo_noindex_auto",
  "content_status",
  "import_status",
  "import_copy",
  "in_stock_min",
  "erp_id",
  "erp_name",
  "research_confidence",
  "needs_check",
  "primary_category_id",
];

/**
 * A `metadata` value as a shopper may see it: without our bookkeeping, and without a reviewer
 * that is not a public name (issue 1736: an email or a user id saved before the rule). The same
 * object when there is nothing to hide. The store filter (order-privacy.ts) calls it on every
 * `metadata`, because a product can be nested in any answer.
 */
export function publicProductMetadata(meta: unknown): unknown {
  if (!meta || typeof meta !== "object" || Array.isArray(meta)) return meta;
  const hide: string[] = PRIVATE_KEYS.filter((k) => k in meta);
  if ("reviewed_by" in meta && !publicStaffName(meta.reviewed_by)) hide.push("reviewed_by");
  if (!hide.length) return meta;
  return Object.fromEntries(Object.entries(meta).filter(([k]) => !hide.includes(k)));
}
