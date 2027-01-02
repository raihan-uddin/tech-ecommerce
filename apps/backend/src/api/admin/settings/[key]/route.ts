import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { ContainerRegistrationKeys, MedusaError } from "@medusajs/framework/utils";
import { auditActor } from "../../../../lib/audit/actor";
import { loadPalettes } from "../../../../lib/client";
import { builderSettingsProblem, savedBuilderSettings } from "../../../../lib/builder-settings";
import { campaignPagesProblem } from "../../../../lib/campaign-pages";
import { bannerImageProblem, bannerProductProblem } from "../../../../lib/home-banners";
import {
  addressRefused,
  loadNotifications,
  nextReviewRequestSince,
  otherAddressesIn,
  shopHosts,
  type NotificationsSettings,
} from "../../../../lib/notifications/gate";
import { businessTextProblem } from "../../../../lib/shop-text-guard";
import { nextHoldSince } from "../../../../lib/pickup-hold";
import { needTileCategoryProblem } from "../../../../lib/shop-by-need";
import { revalidateStorefront } from "../../../../lib/settings/revalidate";
import { isSettingKey, validateSetting } from "../../../../lib/settings/schemas";
import { applyListingOrder } from "../../../../lib/search/sync";
import { refreshStockStates } from "../../../../lib/stock-refresh";
import { SHOP_SETTINGS_MODULE } from "../../../../modules/shop-settings";
import type ShopSettingsModuleService from "../../../../modules/shop-settings/service";
import { themeTags } from "../../../../lib/theme-flags";
import { orThemeBusy, staffEmail } from "../../../../lib/theme-history";
import { logoProblem, paymentLogosProblem } from "../../../../lib/theme-logos";
import { runThemePublish } from "../../../../workflows/settings/theme-history";
import {
  SETTING_CHANGED_MESSAGE,
  updateShopSettingWorkflow,
} from "../../../../workflows/settings/update-shop-setting";

/** Keys whose change the storefront shows (header, footer, checkout): revalidate `settings`. */
const STOREFRONT_KEYS = new Set([
  "business",
  "stock",
  "demand",
  "tax",
  "theme",
  "seo",
  "robots",
  "seo_templates",
  "home_banners",
  "campaign_pages",
  "shop_by_need",
]);

/** Pages that show ready-made package prices (storefront tag `builder`), locale-free. */
const BUILDER_PAGES = ["/", "/package-builder"];

function settingKey(req: MedusaRequest): string {
  const key = req.params.key!;
  if (!isSettingKey(key)) {
    throw new MedusaError(MedusaError.Types.INVALID_DATA, `Unknown setting: ${key}`);
  }
  return key;
}

/** GET /admin/settings/:key → {key, value} (`settings.view`; business also `content.publish`). */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const key = settingKey(req);
  const value = await req.scope
    .resolve<ShopSettingsModuleService>(SHOP_SETTINGS_MODULE)
    .getSetting(key);
  res.json({
    key,
    value,
    // Saved before these were refused, and in the emails that are switched on: the screen names them.
    ...(key === "notifications" && {
      other_addresses: otherAddressesIn(value as NotificationsSettings | null, await shopHosts()),
    }),
  });
}

/**
 * POST /admin/settings/:key {value} (#367, #627): the whole value, validated by the key's schema
 * (400 with readable errors), saved and audited in one workflow. `tax` is Owner only and keeps
 * Medusa's VAT rate in sync; `business` highlights may also be changed by Content & SEO.
 * `theme` (issue 353) needs `theme.edit` + `theme.publish` and is live on the shop at once.
 * `home_banners` (issue 1081): uploaded photos must be on the media host, images, ≤ 2 MB; a
 * slide's linked product (issue 330) must be a published product.
 * `payments` (issue 1115): method logos likewise.
 * `shop_by_need` (issue 1271): every tile's category must exist.
 * `builder` (issues 566, 606): the Builder rules; every chosen product must exist and glass doors
 * take a U-bracket. A value without `security` leaves the saved one as it is. With `base` (the
 * value the form was opened with, or null) the save is refused with 409 when it has changed since.
 * `notifications`: a web address typed in a message must be on the shop's own website, unless that
 * text has it already.
 * `campaign_pages` (issue 244): photos as home banners; categories and products must exist.
 */
export async function POST(
  req: MedusaRequest<{ value?: unknown; base?: Record<string, unknown> | null }>,
  res: MedusaResponse,
) {
  const key = settingKey(req);
  const saved =
    key === "business" || key === "couriers"
      ? await req.scope.resolve<ShopSettingsModuleService>(SHOP_SETTINGS_MODULE).getSetting(key)
      : undefined;
  const check = validateSetting(key, req.body?.value, saved);
  if (!check.ok) {
    res.status(400).json({ type: "invalid_data", message: check.error });
    return;
  }
  // Theme: only a palette designed for this client (clients/<id>/theme.json) can be published.
  if (key === "theme" && !(await loadPalettes()).some((p) => p.id === check.value.palette)) {
    res.status(400).json({ type: "invalid_data", message: "palette: not one of this shop's" });
    return;
  }
  // Theme logos (issue 357): images on this shop's media host only, as for home banners.
  if (key === "theme") {
    const problem = await logoProblem(check.value.logos, process.env.S3_FILE_URL);
    if (problem) {
      res.status(400).json({ type: "invalid_data", message: problem });
      return;
    }
  }
  if (key === "business") {
    const problem = await businessTextProblem(check.value, saved);
    if (problem) {
      res.status(400).json({ type: "invalid_data", message: problem });
      return;
    }
  }
  // Payment method logos (issue 1115): uploaded images on this shop's media host, as theme logos.
  if (key === "payments") {
    const problem = await paymentLogosProblem(check.value, process.env.S3_FILE_URL);
    if (problem) {
      res.status(400).json({ type: "invalid_data", message: problem });
      return;
    }
  }
  // Pickup hold (issue 524): the server stamps when the hold time was switched on.
  if (key === "payments") {
    const previous = await req.scope
      .resolve<ShopSettingsModuleService>(SHOP_SETTINGS_MODULE)
      .getSetting("payments");
    const since = nextHoldSince(previous, check.value.pickup_hold_hours);
    if (since) check.value.pickup_hold_since = since;
    else delete check.value.pickup_hold_since;
  }
  // Review request (issue 559): the server stamps when the email was switched on.
  if (key === "notifications") {
    const previous = await loadNotifications(req.scope);
    const [other] = otherAddressesIn(
      check.value as NotificationsSettings,
      await shopHosts(),
      previous,
    );
    if (other) {
      res.status(400).json({ type: "invalid_data", message: addressRefused(other.address) });
      return;
    }
    const since = nextReviewRequestSince(previous, check.value as NotificationsSettings);
    if (since) check.value.review_request_since = since;
    else delete check.value.review_request_since;
  }
  if (key === "home_banners") {
    const problem =
      (await bannerProductProblem(req.scope, check.value)) ??
      (await bannerImageProblem(check.value, process.env.S3_FILE_URL));
    if (problem) {
      res.status(400).json({ type: "invalid_data", message: problem });
      return;
    }
  }
  if (key === "campaign_pages") {
    const problem = await campaignPagesProblem(req.scope, check.value, process.env.S3_FILE_URL);
    if (problem) {
      res.status(400).json({ type: "invalid_data", message: problem });
      return;
    }
  }
  if (key === "shop_by_need") {
    const problem = await needTileCategoryProblem(
      req.scope,
      (check.value as { tiles?: { category: string }[] }).tiles,
    );
    if (problem) {
      res.status(400).json({ type: "invalid_data", message: problem });
      return;
    }
  }
  if (key === "builder") {
    // A form from before the Security builder (issue 606) sends no `security`: the saved one stays.
    const saved = await savedBuilderSettings(req.scope);
    if (saved?.security && !Object.hasOwn(req.body!.value as object, "security")) {
      check.value.security = saved.security;
    }
    const problem = await builderSettingsProblem(
      req.scope,
      check.value as unknown as Parameters<typeof builderSettingsProblem>[1],
      saved,
    );
    if (problem) {
      res.status(400).json({ type: "invalid_data", message: problem });
      return;
    }
  }
  const actor = auditActor(req);
  // Theme (issue 354): a direct save is published like the screen's Publish, so it is kept in the
  // version list too (empty note, audited as before as `settings.theme.update`; a draft stays).
  const { result } =
    key === "theme"
      ? {
          result: await orThemeBusy(
            res,
            runThemePublish(req.scope, {
              value: check.value,
              note: "",
              actor,
              actorEmail: await staffEmail(req.scope, actor.user_id),
              action: "settings.theme.update",
              rollbackOf: null,
              clearDraftIfUpdatedAt: null,
            }),
          ),
        }
      : await updateShopSettingWorkflow(req.scope)
          .run({
            input: {
              key,
              value: check.value,
              actor,
              ...(key === "builder" ? { base: req.body?.base } : {}),
            },
          })
          .catch((err: MedusaError) => {
            if (key !== "builder" || err.type !== MedusaError.Types.CONFLICT) throw err;
            res.status(409).json({ type: "conflict", message: SETTING_CHANGED_MESSAGE });
            return { result: null };
          });
  // 409 sent: another theme publish held the lock (issue 1420), or the setting has changed.
  if (!result) return;
  // A new listing order (issue 817): the search ranking follows first, then listings and settings
  // are revalidated together, so the edge never caches a page built on the old ranking.
  const listingChanged =
    key === "stock" &&
    (result.previous?.out_of_stock_listing ?? "last") !==
      (result.value.out_of_stock_listing ?? "last");
  if (STOREFRONT_KEYS.has(key) && !listingChanged) {
    // The theme has its own tags (`themeTags`); everything else is on `settings` (delivery,
    // payments, business details), which expires at once.
    void revalidateStorefront(
      key === "theme" ? themeTags(result.previous, result.value) : ["settings"],
      req.scope.resolve(ContainerRegistrationKeys.LOGGER),
    );
  }
  // New Builder rules (issue 566): the builder routes read them on every call; the storefront's
  // cached ready-made package prices (home page and builder hub) are dropped so they follow.
  if (key === "builder") {
    void revalidateStorefront(
      { tags: ["builder"], paths: BUILDER_PAGES },
      req.scope.resolve(ContainerRegistrationKeys.LOGGER),
    );
  }
  // A new low-stock threshold changes product states: search index and product pages follow.
  if (key === "stock" && result.previous?.in_stock_min !== result.value.in_stock_min) {
    void refreshStockStates(req.scope);
  }
  if (listingChanged) {
    void applyListingOrder(req.scope)
      .catch((err: Error) =>
        req.scope
          .resolve(ContainerRegistrationKeys.LOGGER)
          .warn(`[stock] search ranking after a listing-order change failed: ${err.message}`),
      )
      .then(() =>
        revalidateStorefront(
          ["listing", "settings"],
          req.scope.resolve(ContainerRegistrationKeys.LOGGER),
        ),
      );
  }
  res.json({ key, value: result.value });
}
