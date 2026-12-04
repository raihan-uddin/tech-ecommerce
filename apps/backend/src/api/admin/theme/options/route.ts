import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { loadClient, loadPalettes } from "../../../../lib/client";
import { defaultTheme } from "../../../../lib/settings/schemas";

/**
 * GET /admin/theme/options (`theme.view`, issue 358) → {palettes, defaults}: the colour palettes
 * designed for this shop (clients/<id>/theme.json) and the look it was built with, which the
 * Theme & Layout screen shows until the shop saves its own (`GET /admin/settings/theme` = null).
 */
export async function GET(_req: MedusaRequest, res: MedusaResponse) {
  res.json({ palettes: await loadPalettes(), defaults: defaultTheme(await loadClient()) });
}
