import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { MedusaError } from "@medusajs/framework/utils";
import { z } from "@medusajs/framework/zod";
import {
  FILTERS,
  filterCounts,
  inFilter,
  loadIndexability,
} from "../../../../lib/seo-indexability";

const Query = z.object({
  filter: z.enum(FILTERS).default("noindex"),
  q: z.string().trim().max(100).default(""),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

/**
 * GET /admin/seo/indexability (`content.view`, issue 511): products search engines may index and
 * the ones they may not, with the reasons (lib/seo-indexability.ts).
 * Query: filter (all | indexable | noindex | draft | no_photo | unapproved_copy | unchecked_copy
 * | staff; default noindex), q (name or handle), limit, offset.
 * → { products: [{id, title, handle, indexable, reasons}], count, counts (per filter, for this
 * search), site_url (the shop's public address, for robots.txt and sitemap links) }.
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const parsed = Query.safeParse(req.query);
  if (!parsed.success) {
    throw new MedusaError(MedusaError.Types.INVALID_DATA, z.prettifyError(parsed.error));
  }
  const { filter, q, limit, offset } = parsed.data;
  const needle = q.toLowerCase();
  const found = (await loadIndexability(req.scope)).filter(
    (r) => !needle || r.title.toLowerCase().includes(needle) || r.handle.includes(needle),
  );
  const rows = found.filter((r) => inFilter(r, filter));
  res.json({
    products: rows.slice(offset, offset + limit),
    count: rows.length,
    offset,
    limit,
    counts: filterCounts(found),
    site_url: process.env.STOREFRONT_URL?.replace(/\/$/, "") || null,
  });
}
