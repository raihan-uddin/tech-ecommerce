import { describe, expect, it } from "vitest";
import { PROMOTIONS } from "../src/lib/messages.ts";
import {
  campaignOf,
  checkCampaign,
  checkCoupon,
  claimedTotal,
  draftOfList,
  emptyCampaign,
  emptyCoupon,
  formatDhaka,
  fromDhakaInput,
  isSimpleCoupon,
  listBody,
  minimumBatch,
  newCouponBody,
  runState,
  scopeBody,
  timeLeft,
  toDhakaInput,
  type Promotion,
  isSaleForEveryone,
} from "../src/lib/promotions.ts";

const CHECKS = PROMOTIONS.editor.checks;
const COUPON = PROMOTIONS.coupon.checks;

describe("Dhaka time", () => {
  it("reads and writes datetime-local values at UTC+6", () => {
    expect(fromDhakaInput("2027-01-05T10:00")).toBe("2027-01-05T04:00:00.000Z");
    expect(toDhakaInput("2027-01-05T04:00:00.000Z")).toBe("2027-01-05T10:00");
    expect(toDhakaInput("2027-01-31T20:30:00.000Z")).toBe("2027-02-01T02:30");
    expect(fromDhakaInput("")).toBeNull();
    expect(fromDhakaInput("5 Jan")).toBeNull();
    expect(toDhakaInput(null)).toBe("");
    expect(formatDhaka("2027-01-05T04:00:00.000Z")).toBe("5 Jan, 10:00");
  });

  it("says where a list is and how long is left", () => {
    const now = Date.parse("2027-01-05T00:00:00Z");
    const at = (h: number) => new Date(now + h * 3_600_000).toISOString();
    expect(runState({ status: "active", starts_at: at(-1), ends_at: at(1) }, now)).toBe("live");
    expect(runState({ status: "active", starts_at: at(1), ends_at: at(2) }, now)).toBe("upcoming");
    expect(runState({ status: "active", ends_at: at(-1) }, now)).toBe("ended");
    expect(runState({ status: "draft", starts_at: at(-1) }, now)).toBe("draft");
    expect(runState({ status: "active" }, now)).toBe("live");
    expect(timeLeft(at(52), now)).toBe("2d 4h");
    expect(timeLeft(at(1.5), now)).toBe("1h 30m");
    expect(timeLeft(at(-1), now)).toBe("0m");
  });
});

describe("campaign editor", () => {
  const filled = () => ({
    ...emptyCampaign(),
    title: " Eid sale ",
    starts: "2027-01-05T10:00",
    ends: "2027-01-15T23:59",
    discount: { type: "percentage" as const, value: "10" },
    scope: { brand_ids: ["b1"], category_ids: [], product_ids: [] },
  });

  it("accepts a whole campaign and builds the two bodies", () => {
    const d = filled();
    expect(checkCampaign(d, CHECKS)).toEqual({});
    expect(listBody(d)).toEqual({
      title: "Eid sale",
      description: "Eid sale",
      status: "active",
      starts_at: "2027-01-05T04:00:00.000Z",
      ends_at: "2027-01-15T17:59:00.000Z",
    });
    expect(scopeBody(d)).toEqual({
      brand_ids: ["b1"],
      category_ids: [],
      product_ids: [],
      type: "percentage",
      value: 10,
    });
  });

  it("names every field that needs a fix", () => {
    const e = checkCampaign(
      {
        ...emptyCampaign(),
        starts: "2027-01-05T10:00",
        ends: "2027-01-05T09:00",
        discount: { type: "percentage", value: "95" },
        flash: true,
        quantity: "0",
      },
      CHECKS,
    );
    expect(e).toEqual({
      title: CHECKS.title,
      ends: CHECKS.order,
      value: CHECKS.percent,
      scope: CHECKS.scope,
      quantity: CHECKS.quantity,
    });
    expect(checkCampaign({ ...filled(), flash: true, ends: "" }, CHECKS).ends).toBe(
      CHECKS.flashDates,
    );
    expect(
      checkCampaign({ ...filled(), discount: { type: "amount", value: "1.5" } }, CHECKS).value,
    ).toBe(CHECKS.amount);
    expect(scopeBody({ ...filled(), discount: { type: "amount", value: "" } })).toBeNull();
  });

  it("reads the saved campaign back from the list, and ignores lists made elsewhere", () => {
    const list = {
      id: "plist_1",
      title: "Eid sale",
      status: "draft",
      starts_at: "2027-01-05T04:00:00.000Z",
      ends_at: null,
      metadata: {
        campaign: { type: "amount", value: 300, brand_ids: ["b1"], category_ids: ["c1"] },
        flash_deal: true,
      },
    };
    expect(draftOfList(list, { enabled: true, quantities: [20, 20] })).toMatchObject({
      title: "Eid sale",
      active: false,
      starts: "2027-01-05T10:00",
      ends: "",
      discount: { type: "amount", value: "300" },
      scope: { brand_ids: ["b1"], category_ids: ["c1"], product_ids: [] },
      flash: true,
      quantity: "20",
    });
    expect(draftOfList(list, { enabled: true, quantities: [20, 5] }).quantity).toBe("");
    expect(campaignOf({ id: "plist_2", title: "Old", metadata: {} })).toBeNull();
    expect(campaignOf({ id: "plist_3", title: "Bad", metadata: { campaign: { type: "x" } } })).toBe(
      null,
    );
  });

  it("adds up claimed units over the products with a quantity", () => {
    const p = (quantity: number | null, claimed: number | null) => ({
      id: "p",
      title: "P",
      quantity,
      claimed,
      sold_out: false,
      cap_blocked: false,
    });
    expect(claimedTotal([p(10, 4), p(5, 5), p(null, null)])).toEqual({ claimed: 9, quantity: 15 });
    expect(claimedTotal([p(null, null)])).toBeNull();
  });
});

describe("coupons", () => {
  const coupon = () => ({
    ...emptyCoupon(),
    code: "EID300",
    type: "fixed" as const,
    value: "300",
    minimum: "2000",
    ends: "2027-01-15T23:59",
  });

  it("follows chapter 6: a code, a sane discount, and a minimum order for an amount off", () => {
    expect(checkCoupon(coupon(), COUPON)).toEqual({});
    expect(checkCoupon({ ...coupon(), minimum: "" }, COUPON).minimum).toBe(COUPON.minimumNeeded);
    expect(checkCoupon({ ...coupon(), minimum: "500" }, COUPON).minimum).toBe(COUPON.minimumLow);
    expect(checkCoupon({ ...coupon(), code: "eid 10" }, COUPON).code).toBe(COUPON.code);
    expect(
      checkCoupon({ ...coupon(), type: "percentage", value: "10", minimum: "" }, COUPON),
    ).toEqual({});
    expect(checkCoupon({ ...coupon(), type: "percentage", value: "91" }, COUPON).value).toBe(
      COUPON.percent,
    );
    expect(checkCoupon({ ...coupon(), starts: "2027-01-16T00:00" }, COUPON).ends).toBe(
      COUPON.order,
    );
  });

  it("creates a coupon without any usage limit, with its dates as a campaign", () => {
    const body = newCouponBody(coupon(), "bdt");
    expect(body).toEqual({
      code: "EID300",
      type: "standard",
      status: "draft",
      is_automatic: false,
      application_method: {
        type: "fixed",
        target_type: "order",
        allocation: "across",
        value: 300,
        currency_code: "bdt",
      },
      campaign: {
        name: "EID300",
        campaign_identifier: "eid300",
        starts_at: null,
        ends_at: "2027-01-15T17:59:00.000Z",
      },
      metadata: { show_on_offers: false },
    });
    expect(JSON.stringify(body)).not.toMatch(/limit/);
    expect(newCouponBody({ ...coupon(), ends: "" }, "bdt")).not.toHaveProperty("campaign");
  });

  it("writes the minimum order as the cart amount rule, only when it changed", () => {
    const rule = { id: "prule_1", attribute: "original_item_total", values: [{ value: "2000" }] };
    const saved = { id: "promo_1", code: "X", status: "draft", rules: [rule] } as Promotion;
    expect(minimumBatch(saved, "2000")).toBeNull();
    expect(minimumBatch(saved, "3000")).toEqual({
      update: [{ id: "prule_1", operator: "gte", values: ["3000"] }],
    });
    expect(minimumBatch(saved, "")).toEqual({ delete: ["prule_1"] });
    expect(minimumBatch(null, "1500")).toEqual({
      create: [{ attribute: "original_item_total", operator: "gte", values: ["1500"] }],
    });
    expect(minimumBatch(null, "")).toBeNull();
  });

  it("edits only plain order coupons here", () => {
    const base: Promotion = {
      id: "promo_1",
      code: "A",
      status: "active",
      type: "standard",
      is_automatic: false,
      application_method: { type: "percentage", target_type: "order", value: 10 },
      rules: [{ id: "r", attribute: "original_item_total" }],
    };
    expect(isSimpleCoupon(base)).toBe(true);
    expect(isSimpleCoupon({ ...base, is_automatic: true })).toBe(false);
    expect(isSimpleCoupon({ ...base, type: "buyget" })).toBe(false);
    expect(isSimpleCoupon({ ...base, rules: [{ id: "g", attribute: "customer.groups.id" }] })).toBe(
      false,
    );
    expect(
      isSimpleCoupon({
        ...base,
        application_method: { type: "fixed", target_type: "shipping_methods" },
      }),
    ).toBe(false);
  });
});

describe("which price lists are campaigns (issue 2391 review)", () => {
  const sale = { id: "plist_1", title: "Eid", type: "sale" };
  it("shows a Sale list for every shopper", () => {
    expect(isSaleForEveryone(sale)).toBe(true);
    expect(isSaleForEveryone({ ...sale, rules: {} })).toBe(true);
  });
  it("never the bulk prices, a customer group's prices or an override", () => {
    expect(isSaleForEveryone({ ...sale, metadata: { bulk_pricing: true } })).toBe(false);
    expect(isSaleForEveryone({ ...sale, rules: { "customer.groups.id": ["cg_1"] } })).toBe(false);
    expect(isSaleForEveryone({ ...sale, price_list_rules: [{}] })).toBe(false);
    expect(isSaleForEveryone({ ...sale, rules_count: 1 })).toBe(false);
    expect(isSaleForEveryone({ ...sale, type: "override" })).toBe(false);
  });
});
