import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { MedusaError } from "@medusajs/framework/utils";
import { z } from "@medusajs/framework/zod";
import { ISSUE_TYPES, loadSeoIssuesSnapshot, pageIssues } from "../../../../lib/seo-issues";

const Query = z.object({
  type: z.enum(ISSUE_TYPES).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

/**
 * GET /admin/seo/issues (`content.view`, issue 529): the last stored report.
 * Query: type (one issue kind; omit for all), limit (default 50, max 100), offset.
 * `counts` and `total` are the whole report, so the tabs keep their numbers while a tab is open.
 * Nothing has run yet → generated_at null, last_outcome "never", counts at zero, rows [].
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const parsed = Query.safeParse(req.query);
  if (!parsed.success) {
    throw new MedusaError(MedusaError.Types.INVALID_DATA, z.prettifyError(parsed.error));
  }
  const snapshot = await loadSeoIssuesSnapshot(req.scope);
  res.json(pageIssues(snapshot, parsed.data));
}
