import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { z } from "@medusajs/framework/zod";
import { auditActor } from "../../../../../lib/audit/actor";
import { recordAudit } from "../../../../../lib/audit/record";
import {
  GBP_KEY,
  KEYWORDS_KEY,
  KEYWORD_MAX,
  loadSeoState,
  normalizeGbpMap,
  normalizeKeywords,
  showroomList,
} from "../../../../../lib/seo-metrics";
import { SHOP_SETTINGS_MODULE } from "../../../../../modules/shop-settings";
import type ShopSettingsModuleService from "../../../../../modules/shop-settings/service";

const Body = z
  .object({
    keywords: z.array(z.string().max(80)).max(KEYWORD_MAX),
    locations: z
      .array(z.object({ id: z.string().max(20), location: z.string().max(80) }).strict())
      .max(20),
  })
  .strict();

/**
 * POST /admin/seo/metrics/settings (`content.publish`, issue 587).
 * Saves the keyword list and the showroom → Business Profile location map.
 * Audited as counts only. Credentials are not accepted here.
 */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const parsed = Body.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      type: "invalid_data",
      message: "The keyword list can have at most 50 keywords.",
    });
    return;
  }
  const showrooms = await showroomList();
  const keywords = normalizeKeywords(parsed.data.keywords);
  const map = normalizeGbpMap(
    { locations: parsed.data.locations },
    showrooms.map((s) => s.id),
  );
  const settings = req.scope.resolve<ShopSettingsModuleService>(SHOP_SETTINGS_MODULE);
  for (const [key, value] of [
    [KEYWORDS_KEY, { keywords }],
    [GBP_KEY, map],
  ] as const) {
    const [row] = await settings.listShopSettings({ key }, { take: 1 });
    if (row) await settings.updateShopSettings({ id: row.id, value });
    else await settings.createShopSettings({ key, value });
  }
  await recordAudit(req.scope, {
    actor: auditActor(req),
    action: "seo.metrics.settings",
    entity_type: "seo_metrics",
    after: { keywords: keywords.length, locations: map.locations.length },
    source: "medusa",
  });
  res.json(await loadSeoState(req.scope));
}
