import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { auditActor } from "../../../../lib/audit/actor";
import { recordAudit } from "../../../../lib/audit/record";
import {
  indexNowKey,
  indexNowReady,
  LOG_KEY,
  sitemapUrls,
  SUBMIT_ALL_EVERY_MS,
  submitIndexNow,
  withSubmitLock,
  type IndexNowLog,
} from "../../../../lib/indexnow";
import { SHOP_SETTINGS_MODULE } from "../../../../modules/shop-settings";
import type ShopSettingsModuleService from "../../../../modules/shop-settings/service";

const readLog = (req: MedusaRequest) =>
  req.scope
    .resolve<ShopSettingsModuleService>(SHOP_SETTINGS_MODULE)
    .getSetting<IndexNowLog>(LOG_KEY);

/**
 * GET /admin/seo/indexnow (`content.view`, issue 523): whether IndexNow is on (a key, and the
 * shop's address is a production domain), where the key file is and the last pings →
 * {enabled, key_url, log: {day, count, last_at, last_status, last_urls, last_submit_all_at}}.
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const key = indexNowKey();
  const origin = process.env.STOREFRONT_URL?.replace(/\/$/, "");
  const enabled = await indexNowReady();
  res.json({
    enabled,
    key_url: enabled && key && origin ? `${origin}/${key}.txt` : null,
    log: await readLog(req),
  });
}

/**
 * POST /admin/seo/indexnow (`content.publish`): sends every URL of the shop's sitemaps now (the
 * launch-day "submit all"). Once an hour at most (429), one at a time (409); 409 when IndexNow
 * is off; 502 when the sitemap cannot be read → {urls, sent, status}. Every attempt that starts
 * is audited as `seo.indexnow.submit_all` with its outcome (success / failed).
 */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const base = process.env.STOREFRONT_INTERNAL_URL || process.env.STOREFRONT_URL;
  if (!base || !(await indexNowReady())) {
    res.status(409).json({
      type: "not_allowed",
      message: "IndexNow is not set up on this installation (production only, INDEXNOW_KEY).",
    });
    return;
  }
  const last = (await readLog(req))?.last_submit_all_at;
  if (last && Date.now() - Date.parse(last) < SUBMIT_ALL_EVERY_MS) {
    res.status(429).json({
      type: "not_allowed",
      message: "All pages were sent less than an hour ago. Try again later.",
    });
    return;
  }
  const logger = req.scope.resolve(ContainerRegistrationKeys.LOGGER);
  const done = await withSubmitLock(async () => {
    let after: Record<string, unknown> = { outcome: "failed" };
    try {
      let urls: string[];
      try {
        urls = await sitemapUrls(base);
      } catch (err) {
        logger.warn(`[indexnow] submit all: ${(err as Error).message}`);
        after = { outcome: "failed", reason: "sitemap" };
        res
          .status(502)
          .json({ type: "unexpected_state", message: "The sitemap could not be read." });
        return true;
      }
      const result = await submitIndexNow(req.scope, urls, process.env, fetch, {
        submitAll: true,
      });
      after = {
        outcome: result.sent ? "success" : "failed",
        urls: urls.length,
        sent: result.sent,
        status: result.status,
      };
      res.json({ urls: urls.length, sent: result.sent, status: result.status });
      return true;
    } finally {
      // Audited whatever happened; a failing audit write must not turn the answer into a 500.
      try {
        await recordAudit(req.scope, {
          actor: auditActor(req),
          action: "seo.indexnow.submit_all",
          entity_type: "seo",
          entity_id: "indexnow",
          after,
        });
      } catch (err) {
        logger.error(`[audit] ALERT seo.indexnow.submit_all not recorded: ${(err as Error).name}`);
      }
    }
  });
  if (done === null) {
    res.status(409).json({ type: "not_allowed", message: "A submit is already running." });
  }
}
