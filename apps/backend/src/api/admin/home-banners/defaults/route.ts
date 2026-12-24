import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { banglaSiteEnabled } from "../../../../lib/bangla-site";
import { loadClient } from "../../../../lib/client";

type Home = { heroSlides?: unknown[]; heroBanners?: unknown[]; promoBanners?: unknown[] };

/**
 * GET /admin/home-banners/defaults (`content.view`, issue 1081): the banners built into this
 * shop (client.json `home`), which the home page shows for every list the `home_banners` setting
 * does not hold. The admin starts editing from these. → {heroSlides, heroBanners, promoBanners,
 * site_url, bangla_site} (the shop's address, to preview the client's own `/brand/banners/…`
 * photos; whether the Bangla site is on, for the "no Bangla text" warning of issue 329).
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const home = ((await loadClient()) as unknown as { home?: Home }).home ?? {};
  res.json({
    heroSlides: home.heroSlides ?? [],
    heroBanners: home.heroBanners ?? [],
    promoBanners: home.promoBanners ?? [],
    site_url: process.env.STOREFRONT_URL?.replace(/\/$/, "") || null,
    bangla_site: await banglaSiteEnabled(req.scope),
  });
}
