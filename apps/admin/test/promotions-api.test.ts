import { describe, expect, it } from "vitest";
import { allowedRoute } from "../src/lib/admin-api.ts";

// Issue 2391: the Promotions screen's paths, with their own methods and id kinds only.
const PLIST = "plist_01JG3Z8Q4W5E6R7T8Y9W0V1A2B";
const PROMO = "promo_01JG3Z8Q4W5E6R7T8Y9W0V1A2B";
const CAMP = "procamp_01JG3Z8Q4W5E6R7T8Y9W0V1A2B";

describe("promotions pass-through", () => {
  it("lets through price lists, the campaign routes, coupons and their dates", () => {
    for (const [method, path] of [
      ["GET", "/admin/price-lists"],
      ["POST", "/admin/price-lists"],
      ["GET", `/admin/price-lists/${PLIST}`],
      ["POST", `/admin/price-lists/${PLIST}`],
      ["GET", `/admin/price-lists/${PLIST}/flash-deal`],
      ["POST", `/admin/price-lists/${PLIST}/flash-deal`],
      ["POST", `/admin/price-lists/${PLIST}/campaign`],
      ["POST", "/admin/price-campaigns/preview"],
      ["GET", "/admin/promotions"],
      ["POST", "/admin/promotions"],
      ["GET", `/admin/promotions/${PROMO}`],
      ["POST", `/admin/promotions/${PROMO}`],
      ["POST", `/admin/promotions/${PROMO}/rules/batch`],
      ["POST", `/admin/promotions/${PROMO}/activate`],
      ["POST", "/admin/campaigns"],
      ["POST", `/admin/campaigns/${CAMP}`],
      ["GET", `/admin/campaigns/${CAMP}`],
    ] as const) {
      expect([method, path, allowedRoute(method, path) !== null]).toEqual([method, path, true]);
    }
  });

  it("refuses other methods, other id kinds and the routes nobody here needs", () => {
    for (const [method, path] of [
      ["DELETE", `/admin/price-lists/${PLIST}`],
      ["DELETE", `/admin/promotions/${PROMO}`],
      ["GET", `/admin/price-lists/${PLIST}/campaign`],
      ["GET", "/admin/price-campaigns/preview"],
      ["GET", `/admin/price-lists/${PLIST}/margin-check`],
      ["POST", `/admin/price-lists/${PLIST}/prices/batch`],
      ["POST", `/admin/price-lists/${PROMO}`],
      ["POST", `/admin/promotions/${PLIST}`],
      ["POST", `/admin/campaigns/${PROMO}`],
      ["GET", "/admin/campaigns"],
      ["POST", `/admin/promotions/${PROMO}/target-rules/batch`],
      ["POST", `/admin/promotions/${PROMO}/buy-rules/batch`],
      ["POST", "/admin/price-lists/campaign-preview"],
    ] as const) {
      expect([method, path, allowedRoute(method, path)]).toEqual([method, path, null]);
    }
  });
});
