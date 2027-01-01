import { describe, expect, it } from "vitest";
import { PROMOTIONS } from "../src/lib/messages.ts";
import {
  campaignIdentifier,
  campaignOf,
  checkCampaign,
  checkCoupon,
  couponChangedElsewhere,
  claimedTotal,
  draftOfList,
  emptyCampaign,
  draftOfCoupon,
  emptyCoupon,
  formatDhaka,
  fromDhakaInput,
  isCodeTaken,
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
  campaignSteps,
  changedListFields,
  foreignChanges,
  sells,
  willSell,
  flashQuantity,
  needsFill,
  promotionRights,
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
        price_campaign: { type: "amount", value: 300, brand_ids: ["b1"], category_ids: ["c1"] },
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
    expect(
      campaignOf({ id: "plist_3", title: "Bad", metadata: { price_campaign: { type: "x" } } }),
    ).toBe(null);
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
        campaign_identifier: expect.stringMatching(/^eid300-[a-z0-9]{6}$/),
        starts_at: null,
        ends_at: "2027-01-15T17:59:00.000Z",
      },
      metadata: { show_on_offers: false },
    });
    expect(JSON.stringify(body)).not.toMatch(/limit/);
    expect(newCouponBody({ ...coupon(), ends: "" }, "bdt")).not.toHaveProperty("campaign");
  });

  it("names the campaign of the dates anew each time, so the code can be used again", () => {
    const made = new Set(Array.from({ length: 50 }, () => campaignIdentifier(" EID10 ")));
    expect(made.size).toBe(50);
    for (const name of made) expect(name).toMatch(/^eid10-[a-z0-9]{6}$/);
  });

  it("says that the code is taken only when Medusa says it of the code", () => {
    expect(isCodeTaken("Promotion with code: EID10, already exists.")).toBe(true);
    for (const other of [
      "Promotion campaign with campaign_identifier: eid10, already exists.",
      "Invalid request: Value for field 'code' must be unique",
      "",
      null,
    ]) {
      expect(isCodeTaken(other)).toBe(false);
    }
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
    // One product's own sale (issue 2390) is changed on the product screen.
    expect(isSaleForEveryone({ ...sale, metadata: { single_sale: { variant_id: "v1" } } })).toBe(
      false,
    );
    expect(isSaleForEveryone({ ...sale, rules: { "customer.groups.id": ["cg_1"] } })).toBe(false);
    expect(isSaleForEveryone({ ...sale, price_list_rules: [{}] })).toBe(false);
    expect(isSaleForEveryone({ ...sale, rules_count: 1 })).toBe(false);
    expect(isSaleForEveryone({ ...sale, type: "override" })).toBe(false);
  });
});

describe("saving a campaign (review of PR 2396)", () => {
  const meta = {
    brand_ids: ["b1"],
    category_ids: [],
    product_ids: [],
    type: "percentage" as const,
    value: 10,
  };
  const draft = {
    title: "Eid",
    active: true,
    starts: "",
    ends: "",
    discount: { type: "percentage" as const, value: "10" },
    scope: { brand_ids: ["b1"], category_ids: [], product_ids: [] },
    flash: false,
    quantity: "",
  };

  it("keeps one quantity for all, no limit as empty, and says when they differ", () => {
    expect(flashQuantity([])).toEqual({ value: "", mixed: false });
    expect(flashQuantity([null, null])).toEqual({ value: "", mixed: false });
    expect(flashQuantity([20, 20])).toEqual({ value: "20", mixed: false });
    expect(flashQuantity([20, 5])).toEqual({ value: "", mixed: true });
    expect(flashQuantity([20, null])).toEqual({ value: "", mixed: true });
  });

  it("fills again only for another scope, discount or below-margin choice", () => {
    expect(needsFill(null, draft, false)).toBe(true);
    expect(needsFill(meta, draft, false)).toBe(false);
    expect(needsFill(meta, { ...draft, title: "Other", ends: "2027-02-01T10:00" }, false)).toBe(
      false,
    );
    expect(
      needsFill(meta, { ...draft, discount: { type: "percentage", value: "50" } }, false),
    ).toBe(true);
    expect(
      needsFill(meta, { ...draft, scope: { ...draft.scope, product_ids: ["p1"] } }, false),
    ).toBe(true);
    // The Owner's override is part of what was saved.
    expect(needsFill({ ...meta, include_below_margin: true }, draft, true)).toBe(false);
    expect(needsFill({ ...meta, include_below_margin: true }, draft, false)).toBe(true);
    expect(needsFill(meta, draft, true)).toBe(true);
  });

  it("writes prices before switching on, and switches off first", () => {
    const base = {
      isNew: false,
      wasActive: true,
      active: true,
      fields: true,
      fill: true,
      flash: true,
    };
    expect(campaignSteps({ ...base, isNew: true, wasActive: false })).toEqual([
      "create",
      "fill",
      "flash",
      "on",
    ]);
    expect(campaignSteps({ ...base, isNew: true, wasActive: false, active: false })).toEqual([
      "create",
      "fill",
      "flash",
    ]);
    // Running, 50% → 10% with new dates: off (with the dates), the new prices, on again.
    expect(campaignSteps(base)).toEqual(["fields", "fill", "flash", "on"]);
    expect(campaignSteps({ ...base, fields: false, flash: false })).toEqual([
      "fields",
      "fill",
      "on",
    ]);
    // Running, a new name only: no fill, stays on.
    expect(campaignSteps({ ...base, fill: false, flash: false })).toEqual(["fields"]);
    // Switching off never waits for the fill.
    expect(campaignSteps({ ...base, active: false })).toEqual(["fields", "fill", "flash"]);
    // Switching on is last.
    expect(campaignSteps({ ...base, wasActive: false })).toEqual(["fill", "fields", "flash", "on"]);
    expect(campaignSteps({ ...base, fields: false, fill: false, flash: false })).toEqual([]);
  });

  it("writes only the name and dates staff changed, never the status (review H1)", () => {
    const initial = {
      ...emptyCampaign(),
      title: "Eid",
      starts: "2027-01-10T00:00",
      ends: "2027-01-20T23:59",
    };
    expect(changedListFields(initial, { ...initial, title: "Eid 2", active: false })).toEqual({
      title: "Eid 2",
      description: "Eid 2",
    });
    expect(changedListFields(initial, { ...initial, ends: "" })).toEqual({ ends_at: null });
    expect(changedListFields(initial, initial)).toEqual({});
  });

  it("an ended campaign sells again only with a later end (review M2)", () => {
    const now = new Date("2027-01-15T00:00:00Z").getTime();
    const ended = { status: "active", ends_at: "2027-01-10T00:00:00Z" };
    expect(sells(ended, now)).toBe(false);
    expect(sells({ status: "active", ends_at: null }, now)).toBe(true);
    expect(sells({ status: "draft", ends_at: null }, now)).toBe(false);
    const draft = { ...emptyCampaign(), active: true, ends: "2027-01-09T23:59" };
    expect(willSell(draft, now)).toBe(false);
    expect(willSell({ ...draft, ends: "2027-02-01T23:59" }, now)).toBe(true);
    expect(willSell({ ...draft, ends: "" }, now)).toBe(true);
    expect(willSell({ ...draft, active: false, ends: "" }, now)).toBe(false);
  });

  it("tells this page's own changes from someone else's (review M2)", () => {
    const before = {
      id: "plist_1",
      title: "Eid",
      status: "active",
      ends_at: "2027-02-01T00:00:00.000Z",
      metadata: { price_campaign: { type: "percentage", value: 5 } },
    };
    const after = {
      ...before,
      status: "draft",
      metadata: { price_campaign: { value: 10, type: "percentage" } },
    };
    const sent = { status: ["draft"], price_campaign: [{ type: "percentage", value: 10 }] };
    expect(foreignChanges(before, after, sent)).toEqual([]);
    // Someone else: a new end date, and 20% instead of the 10% sent.
    expect(foreignChanges(before, { ...after, ends_at: "2027-03-01T00:00:00.000Z" }, sent)).toEqual(
      ["ends_at"],
    );
    expect(
      foreignChanges(
        before,
        { ...after, metadata: { price_campaign: { type: "percentage", value: 20 } } },
        sent,
      ),
    ).toEqual(["price_campaign"]);
    // "draft" is this page's own only when this save sent it.
    expect(foreignChanges(before, { ...before, status: "draft" }, {})).toEqual(["status"]);
    // A list kind changed elsewhere counts too.
    expect(
      foreignChanges(
        before,
        { ...before, metadata: { ...before.metadata, bulk_pricing: true } },
        {},
      ),
    ).toEqual(["bulk_pricing"]);
  });

  it("keeps the seconds of a saved time", () => {
    expect(toDhakaInput("2027-02-10T17:59:59.000Z")).toBe("2027-02-10T23:59:59");
    expect(fromDhakaInput("2027-02-10T23:59:59")).toBe("2027-02-10T17:59:59.000Z");
    expect(toDhakaInput("2027-02-10T17:59:00.000Z")).toBe("2027-02-10T23:59");
  });

  it("shows campaigns only with cost.view, as the API", () => {
    expect(promotionRights({ role: "sales_showroom", permissions: ["prices.view"] }).view).toBe(
      false,
    );
    expect(
      promotionRights({ role: "accounts", permissions: ["prices.view", "cost.view"] }),
    ).toMatchObject({ view: true, edit: false });
    expect(
      promotionRights({
        role: "manager",
        permissions: ["prices.view", "prices.edit", "cost.view"],
      }),
    ).toMatchObject({ view: true, edit: true, owner: false });
    expect(promotionRights({ role: "owner", permissions: [] })).toMatchObject({
      view: true,
      edit: true,
      owner: true,
    });
  });

  it("leaves coupons with a usage limit or a budget to the old admin", () => {
    const coupon = {
      id: "promo_1",
      code: "A10",
      status: "draft",
      type: "standard",
      is_automatic: false,
      application_method: { type: "percentage", value: 10, target_type: "order" },
      rules: [],
    };
    expect(isSimpleCoupon(coupon)).toBe(true);
    expect(isSimpleCoupon({ ...coupon, limit: 100 })).toBe(false);
    expect(
      isSimpleCoupon({ ...coupon, campaign: { id: "procamp_1", budget: { limit: 5000 } } }),
    ).toBe(false);
  });
});

describe("couponChangedElsewhere (issue 2449)", () => {
  const was: Promotion = {
    id: "promo_1",
    code: "EID10",
    status: "draft",
    type: "standard",
    application_method: { type: "percentage", value: 10, target_type: "order" },
    rules: [],
    campaign: null,
    metadata: {},
  };
  const form = { ...draftOfCoupon(was), code: " EID15 ", value: "015", status: "active" as const };

  it("names a change of anything the form edits, the campaign, or what the form cannot show", () => {
    expect(couponChangedElsewhere(was, { ...was }, [])).toBe(false);
    for (const change of [
      { code: "EID11" },
      { status: "active" },
      { application_method: { ...was.application_method, value: 11 } },
      { application_method: { ...was.application_method, type: "fixed" } },
      { rules: [{ id: "r", attribute: "original_item_total", values: [{ value: "500" }] }] },
      { rules: [{ id: "r", attribute: "customer.groups.id", values: [{ value: "g" }] }] },
      { campaign: { id: "procamp_1", ends_at: "2027-02-01T00:00:00.000Z" } },
      { metadata: { show_on_offers: true } },
    ]) {
      expect(couponChangedElsewhere(was, { ...was, ...change }, [])).toBe(true);
    }
    // What no form edits (another feature's note) is not a change of the coupon.
    expect(couponChangedElsewhere(was, { ...was, metadata: { note: "x" } }, [])).toBe(false);
  });

  it("names another comparison or a second amount of the minimum order, also with the same first amount", () => {
    const rule = (operator: string, ...values: string[]) => ({
      id: "r",
      attribute: "original_item_total",
      operator,
      values: values.map((value) => ({ value })),
    });
    const before = { ...was, rules: [rule("gte", "500")] };
    const minimum = draftOfCoupon(before);
    expect(couponChangedElsewhere(before, { ...before }, [])).toBe(false);
    for (const rules of [
      [rule("gt", "500")],
      [rule("gte", "500", "900")],
      [rule("gte", "500"), rule("gte", "900")],
    ]) {
      expect(couponChangedElsewhere(before, { ...before, rules }, [])).toBe(true);
      expect(couponChangedElsewhere(before, { ...before, rules }, [minimum])).toBe(true);
      // Saved here over such a rule: it is as this screen leaves it.
      expect(couponChangedElsewhere({ ...before, rules }, before, [minimum])).toBe(false);
    }
    // The minimum that a save of this page added or took out.
    expect(couponChangedElsewhere(was, before, [minimum])).toBe(false);
    expect(couponChangedElsewhere(before, was, [{ ...minimum, minimum: "" }])).toBe(false);
  });

  it("does not take a save of this page that stopped part way for someone else's", () => {
    const half = {
      ...was,
      code: "EID15",
      application_method: { ...was.application_method, value: 15 },
    };
    expect(couponChangedElsewhere(was, half, [form])).toBe(false);
    expect(couponChangedElsewhere(was, { ...half, code: "OTHER" }, [form])).toBe(true);
    // The campaign a save of this page made for the dates, but not one it never asked for.
    const dated = { ...half, campaign: { id: "procamp_1", ends_at: "2027-02-01T00:00:00.000Z" } };
    const ends = draftOfCoupon(dated).ends;
    expect(couponChangedElsewhere(was, dated, [{ ...form, ends }])).toBe(false);
    expect(couponChangedElsewhere(was, dated, [form])).toBe(true);
  });
});
