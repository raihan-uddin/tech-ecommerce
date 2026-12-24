import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import {
  CURRENCY,
  DELIVERY_DHAKA,
  DELIVERY_OUTSIDE,
  STORE_PICKUP,
} from "../../../../lib/seed-store";
import { publicCampaignPages } from "../../../../lib/campaign-pages";
import { publicHomeBanners } from "../../../../lib/home-banners";
import { demandSettings } from "../../../../lib/demand-settings";
import { readFreeDelivery } from "../../../../lib/free-delivery";
import { paymentMarks } from "../../../../lib/payments/gateway-config";
import { INTEGRATIONS_MODULE } from "../../../../modules/integrations";
import type IntegrationsModuleService from "../../../../modules/integrations/service";
import { outOfStockListing } from "../../../../lib/stock-state";

type Option = {
  type?: { code?: string } | null;
  prices?: { amount: number; currency_code: string; price_rules?: unknown[] | null }[];
};

/**
 * GET /store/settings/storefront → {storefront: {delivery: {inside_dhaka, outside_dhaka, pickup,
 * free_over}}} so the product page can show delivery charges before a cart exists. Read live from
 * the seeded shipping options (by type code), so a fee changed in the admin shows here too; null
 * when an option is missing. Storefront cache tag: `settings`.
 *
 * `delivery.free_over` (issue 964): home delivery is free for a cart of at least this many taka.
 * Read from the shipping options' prices (`readFreeDelivery`): an amount only when checkout waives
 * every home-delivery fee from it, else null and the storefront says nothing about it.
 *
 * `analytics.ga4_measurement_id` (#549): the GA4 id from the `ga4` integration (admin Business &
 * legal → Integrations), or null. Only that public id is read; no other connector value is exposed.
 * `analytics.meta_pixel_id` (issue 558): the Meta pixel id from the `meta` integration, or null,
 * and `analytics.meta_server_events`: whether a Conversions API token is saved (never the token).
 *
 * `demand {notify_me, product_requests}` (#323): whether the storefront shows the Notify me and
 * Request this product buttons.
 *
 * `tax {vat_rate_pct, prices_include_tax}` (#627): the storefront words its VAT line from it and
 * says nothing at 0 %.
 *
 * `theme` (issue 353): the published Theme & Layout choices, or null until the shop saves any
 * (the storefront then keeps the look it was built with).
 *
 * `seo_verification {google, bing}` (issue 526): the Search Console and Bing Webmaster verification
 * tokens (public by design: they are meta tags in the page head), "" when not set. The account
 * statuses and notes in the same setting stay admin-only.
 *
 * `robots {blocked}` (issue 520): the crawler ids the shop blocks in robots.txt ([] = none).
 *
 * `seo_templates` (issue 514): the title and description templates per page type from admin →
 * SEO Center, or null until saved (the storefront then uses its built-in text).
 *
 * `home_banners` (issue 1081): hero slides, side banners and promo banners edited in admin, or
 * null; a list it does not hold comes from client.json. Only the entries shown now: switched-off
 * and scheduled ones stay in the admin.
 *
 * `campaign_pages {campaigns}` (issues 243, 244): the campaign landing pages staff switched on,
 * upcoming, live and ended (the storefront works out which from the dates); drafts stay in the
 * admin.
 * `shop_by_need` (issue 1271): the home Shop by need tiles edited in admin, or {} / null; without
 * `tiles` the storefront shows client.json's.
 *
 * `payment_marks`, `payment_gateway` (issue 945): the online payment marks the footer may show
 * and the card gateway's name (or null). Not stored: worked out from the gateways the payment
 * step offers (`paymentMarks`), so a gateway switched off in admin is gone from both.
 */
/*
 * `listing.out_of_stock` (issue 817): where category and brand pages put sold-out products,
 * `last` | `natural` | `hide` (Settings → Business & legal → Stock).
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const { data } = await req.scope.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "shipping_option",
    fields: ["type.code", "prices.amount", "prices.currency_code", "prices.price_rules.attribute"],
    filters: {},
  });
  const amount = (code: string) => {
    const option = (data as Option[]).find((o) => o.type?.code === code);
    // The plain fee: the price with no rule (the region's copy and the free-delivery price of
    // issue 964 carry rules).
    const price = option?.prices?.find(
      (p) => p.currency_code === CURRENCY && !p.price_rules?.length,
    );
    return price ? Number(price.amount) : null;
  };
  const integrations = req.scope.resolve<IntegrationsModuleService>(INTEGRATIONS_MODULE);
  const ga4 = await integrations.getRow("ga4");
  const meta = await integrations.getRow("meta");
  const settings = req.scope.resolve<{ getSetting(key: string): Promise<unknown> }>(
    "shop_settings",
  );
  const tax = (await settings.getSetting("tax")) as {
    vat_rate_pct?: number;
    prices_include_tax?: boolean;
  } | null;
  const seo = (await settings.getSetting("seo")) as {
    verification?: { google?: string; bing?: string };
  } | null;
  res.json({
    storefront: {
      robots: {
        blocked:
          ((await settings.getSetting("robots")) as { blocked?: string[] } | null)?.blocked ?? [],
      },
      seo_verification: {
        google: seo?.verification?.google ?? "",
        bing: seo?.verification?.bing ?? "",
      },
      analytics: {
        ga4_measurement_id: ga4?.settings?.measurement_id ?? null,
        meta_pixel_id: meta?.settings?.pixel_id ?? null,
        meta_server_events: !!meta?.settings?.pixel_id && !!meta.credentials?.access_token,
      },
      demand: await demandSettings(req.scope),
      listing: { out_of_stock: await outOfStockListing(req.scope) },
      theme: await settings.getSetting("theme"),
      seo_templates: await settings.getSetting("seo_templates"),
      home_banners: publicHomeBanners(await settings.getSetting("home_banners"), Date.now()),
      campaign_pages: publicCampaignPages(await settings.getSetting("campaign_pages")),
      shop_by_need: await settings.getSetting("shop_by_need"),
      tax: {
        vat_rate_pct: tax?.vat_rate_pct ?? 0,
        prices_include_tax: tax?.prices_include_tax !== false,
      },
      delivery: {
        inside_dhaka: amount(DELIVERY_DHAKA),
        outside_dhaka: amount(DELIVERY_OUTSIDE),
        pickup: amount(STORE_PICKUP),
        free_over: await readFreeDelivery(req.scope),
      },
      ...(await paymentMarks(req.scope)),
    },
  });
}
