import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { auditActor } from "../../../../lib/audit/actor";
import { recordAudit } from "../../../../lib/audit/record";
import {
  indexNowKey,
  LOG_KEY,
  sitemapUrls,
  submitIndexNow,
  type IndexNowLog,
} from "../../../../lib/indexnow";
import { SHOP_SETTINGS_MODULE } from "../../../../modules/shop-settings";
import type ShopSettingsModuleService from "../../../../modules/shop-settings/service";

/**
 * GET /admin/seo/indexnow (`content.view`, issue 523): whether IndexNow is on, where the key file
 * is and the last pings → {enabled, key_url, log: {day, count, last_at, last_status, last_urls}}.
 * The key itself is not secret (it is public at key_url) but is not needed here.
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const key = indexNowKey();
  const origin = process.env.STOREFRONT_URL?.replace(/\/$/, "");
  const log = await req.scope
    .resolve<ShopSettingsModuleService>(SHOP_SETTINGS_MODULE)
    .getSetting<IndexNowLog>(LOG_KEY);
  res.json({
    enabled: Boolean(key && origin),
    key_url: key && origin ? `${origin}/${key}.txt` : null,
    log,
  });
}

/**
 * POST /admin/seo/indexnow (`content.publish`): sends every URL of the shop's sitemaps now (the
 * launch-day "submit all"), audited as `seo.indexnow.submit_all`. 409 when IndexNow is off;
 * 502 when the sitemap cannot be read → {urls, sent, status}.
 */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const base = process.env.STOREFRONT_INTERNAL_URL || process.env.STOREFRONT_URL;
  if (!indexNowKey() || !process.env.STOREFRONT_URL || !base) {
    res
      .status(409)
      .json({ type: "not_allowed", message: "IndexNow is not set up (INDEXNOW_KEY)." });
    return;
  }
  let urls: string[];
  try {
    urls = await sitemapUrls(base);
  } catch (err) {
    req.scope
      .resolve(ContainerRegistrationKeys.LOGGER)
      .warn(`[indexnow] submit all: ${(err as Error).message}`);
    res.status(502).json({ type: "unexpected_state", message: "The sitemap could not be read." });
    return;
  }
  const result = await submitIndexNow(req.scope, urls);
  await recordAudit(req.scope, {
    actor: auditActor(req),
    action: "seo.indexnow.submit_all",
    entity_type: "seo",
    entity_id: "indexnow",
    after: { urls: urls.length, sent: result.sent, status: result.status },
  });
  res.json({ urls: urls.length, sent: result.sent, status: result.status });
}
