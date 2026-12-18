import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { auditActor } from "../../../../lib/audit/actor";
import { recordAudit } from "../../../../lib/audit/record";
import {
  loadSitemapCounts,
  publicSiteUrl,
  refreshSitemapCounts,
  withSitemapLock,
} from "../../../../lib/seo-sitemaps";

/**
 * GET /admin/seo/sitemaps (`content.view`, issue 529): the stored EN and /bn URL counts.
 * Does not fetch the storefront. Never run → zeros and last_outcome "never".
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const snapshot = await loadSitemapCounts(req.scope);
  res.json({ ...snapshot, site_url: publicSiteUrl(process.env) });
}

/**
 * POST /admin/seo/sitemaps (`content.publish`): read the storefront sitemaps and store the counts.
 * 409 when no storefront address is set, or a count is already running. 502 when the XML cannot
 * be read; the previous counts stay. Audited as `seo.sitemaps.refresh` (counts only, no URL list).
 */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const logger = req.scope.resolve(ContainerRegistrationKeys.LOGGER);
  const done = await withSitemapLock(async () => {
    let after: Record<string, unknown> = { outcome: "failed" };
    try {
      const result = await refreshSitemapCounts(req.scope, process.env, fetch);
      after = {
        outcome: result.snapshot.last_outcome,
        en: result.snapshot.en,
        bn: result.snapshot.bn,
        files: result.snapshot.files.length,
        complete: result.snapshot.complete,
      };
      if (result.status === "no_base") {
        res.status(409).json({
          type: "not_allowed",
          message: "The storefront address is not set, so the sitemaps could not be read.",
        });
        return true;
      }
      if (result.status === "unread") {
        res.status(502).json({
          type: "unexpected_state",
          message: "The sitemap could not be read.",
        });
        return true;
      }
      res.json({ ...result.snapshot, site_url: publicSiteUrl(process.env) });
      return true;
    } finally {
      try {
        await recordAudit(req.scope, {
          actor: auditActor(req),
          action: "seo.sitemaps.refresh",
          entity_type: "seo",
          entity_id: "sitemaps",
          after,
        });
      } catch (err) {
        logger.error(`[audit] ALERT seo.sitemaps.refresh not recorded: ${(err as Error).name}`);
      }
    }
  });
  if (done === null) {
    res.status(409).json({ type: "not_allowed", message: "A sitemap count is already running." });
  }
}
