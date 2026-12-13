import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";

/**
 * SEO Center: which products search engines may index, and why not (issue 511). The same rule
 * as the shop's product page robots tag and sitemap (`productNoindex` in the storefront,
 * `productIndexable` in lib/storefront-revalidate.ts), split into reasons staff can act on:
 * - `draft`: not published, so there is no page at all;
 * - `no_photo`: no photo, or flagged `needs_photo`;
 * - `unapproved_copy` / `unchecked_copy`: hidden by the catalogue loader until the shop's own
 *   text is approved (`metadata.seo_noindex_auto`, lib/import-catalogue.ts);
 * - `staff`: "Hide from Google" switched on by staff (`seo_noindex` without loader reasons).
 * Bangla product pages stay noindex until translated (HANDOFF §2): not a per-product reason.
 */
export const REASONS = ["draft", "no_photo", "unapproved_copy", "unchecked_copy", "staff"] as const;
export type Reason = (typeof REASONS)[number];
export const FILTERS = ["all", "indexable", "noindex", ...REASONS] as const;
export type Filter = (typeof FILTERS)[number];

export type IndexabilityProduct = {
  id: string;
  title: string;
  handle: string;
  status: string;
  thumbnail?: string | null;
  metadata?: Record<string, unknown> | null;
};

export type IndexabilityRow = {
  id: string;
  title: string;
  handle: string;
  indexable: boolean;
  reasons: Reason[];
};

export function indexabilityRow(p: IndexabilityProduct): IndexabilityRow {
  const meta = p.metadata ?? {};
  const reasons: Reason[] = [];
  if (p.status !== "published") reasons.push("draft");
  if (meta.needs_photo === true || !p.thumbnail) reasons.push("no_photo");
  if (meta.seo_noindex === true) {
    const auto = Array.isArray(meta.seo_noindex_auto) ? (meta.seo_noindex_auto as unknown[]) : null;
    const copy = (["unapproved_copy", "unchecked_copy"] as const).filter((r) => auto?.includes(r));
    reasons.push(...copy);
    // Set by staff, or a loader flag with no reason left that still hides the page.
    if (!auto || (!copy.length && !reasons.includes("no_photo"))) reasons.push("staff");
  }
  return { id: p.id, title: p.title, handle: p.handle, indexable: !reasons.length, reasons };
}

export function inFilter(row: IndexabilityRow, filter: Filter): boolean {
  if (filter === "all") return true;
  if (filter === "indexable") return row.indexable;
  if (filter === "noindex") return !row.indexable;
  return row.reasons.includes(filter);
}

export function filterCounts(rows: IndexabilityRow[]): Record<Filter, number> {
  return Object.fromEntries(
    FILTERS.map((f) => [f, rows.filter((r) => inFilter(r, f)).length]),
  ) as Record<Filter, number>;
}

/** Every product as a row, by name. The whole catalogue in memory, as products-overview does. */
export async function loadIndexability(container: MedusaContainer): Promise<IndexabilityRow[]> {
  const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "product",
    fields: ["id", "title", "handle", "status", "thumbnail", "metadata"],
  });
  return (data as IndexabilityProduct[])
    .map(indexabilityRow)
    .sort((a, b) => a.title.localeCompare(b.title, "en", { sensitivity: "base" }));
}
