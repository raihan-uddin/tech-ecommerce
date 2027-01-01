import { describe, expect, it } from "vitest";
import {
  cardLimits,
  cardRefused,
  noPrice,
  parseTaka,
  priceRights,
  pricingChanged,
  type Pricing,
} from "../src/lib/price.ts";

const base: Pricing = {
  variant_id: "variant_1",
  amount: 4500,
  shop_amount: 4500,
  region_amount: null,
  card_amount: null,
  call_for_price: false,
  price_updated_at: null,
};

describe("priceRights (issue 2314): the default roles", () => {
  const roles: Record<string, string[]> = {
    owner: [
      "catalogue.edit",
      "catalogue.view",
      "cost.edit",
      "cost.view",
      "prices.edit",
      "prices.view",
    ],
    manager: ["catalogue.edit", "catalogue.view", "cost.view", "prices.edit", "prices.view"],
    accounts: ["catalogue.view", "cost.view", "prices.view"],
    order_manager: ["catalogue.view", "prices.view"],
    writer: ["catalogue.edit_content", "catalogue.view"],
  };
  it("Owner changes everything, cost too", () => {
    expect(priceRights(roles.owner!)).toEqual({
      view: true,
      shop: true,
      card: true,
      costView: true,
      costEdit: true,
    });
  });
  it("Manager changes prices and sees the cost, read-only", () => {
    expect(priceRights(roles.manager!)).toMatchObject({
      shop: true,
      costView: true,
      costEdit: false,
    });
  });
  it("Accounts sees prices and cost, changes nothing", () => {
    expect(priceRights(roles.accounts!)).toEqual({
      view: true,
      shop: false,
      card: false,
      costView: true,
      costEdit: false,
    });
  });
  it("Order manager sees prices only, no cost", () => {
    expect(priceRights(roles.order_manager!)).toMatchObject({
      view: true,
      card: false,
      costView: false,
    });
  });
  it("Writer sees no prices", () => {
    expect(priceRights(roles.writer!)).toEqual({
      view: false,
      shop: false,
      card: false,
      costView: false,
      costEdit: false,
    });
  });
  it("needs prices.view for anything, and catalogue.edit for the shop price", () => {
    expect(priceRights(["prices.edit", "cost.view", "cost.edit"]).card).toBe(false);
    expect(priceRights(["prices.edit", "cost.view", "cost.edit"]).costView).toBe(false);
    expect(priceRights(["prices.view", "prices.edit"])).toMatchObject({ card: true, shop: false });
  });
});

describe("parseTaka", () => {
  it("takes whole taka, with or without BD grouping", () => {
    expect(parseTaka("18500")).toBe(18500);
    expect(parseTaka(" 1,18,500 ")).toBe(118500);
    expect(parseTaka("0")).toBe(0);
    expect(parseTaka("100000000")).toBe(100_000_000);
  });
  it("is null when empty", () => {
    expect(parseTaka("")).toBeNull();
    expect(parseTaka("   ")).toBeNull();
  });
  it("refuses fractions, signs, letters and more than the maximum", () => {
    for (const t of ["4999.5", "-5", "+5", "5e3", "৳500", "abc", ",500", "100000001"]) {
      expect(parseTaka(t), t).toBe("invalid");
    }
  });
});

describe("card price limits, as the server's check", () => {
  it("between the cash price and 1.5 × it, rounded down", () => {
    expect(cardLimits(4500)).toEqual({ min: 4500, max: 6750 });
    expect(cardLimits(999)).toEqual({ min: 999, max: 1498 });
  });
  it("refuses outside the limits and without a cash price", () => {
    expect(cardRefused(4600, 4500)).toBe(false);
    expect(cardRefused(6750, 4500)).toBe(false);
    expect(cardRefused(6751, 4500)).toBe(true);
    expect(cardRefused(4499, 4500)).toBe(true);
    expect(cardRefused(5000, null)).toBe(true);
  });
});

describe("noPrice", () => {
  it("warns only for a published product with no price and call for price off", () => {
    const none = { ...base, amount: null, shop_amount: null };
    expect(noPrice(true, none)).toBe(true);
    expect(noPrice(false, none)).toBe(false);
    expect(noPrice(true, { ...none, call_for_price: true })).toBe(false);
    expect(noPrice(true, base)).toBe(false);
  });
});

describe("pricingChanged", () => {
  it("is false for the same prices, whatever else the answer holds", () => {
    expect(pricingChanged(base, { ...base, margin_pct: 3 })).toBe(false);
    expect(pricingChanged(base, { ...base, cost_amount: null })).toBe(false);
  });
  it("is true when any price, the switch or the cost changed", () => {
    expect(pricingChanged(base, { ...base, shop_amount: 4600 })).toBe(true);
    expect(pricingChanged(base, { ...base, region_amount: 4400 })).toBe(true);
    expect(pricingChanged(base, { ...base, card_amount: 5000 })).toBe(true);
    expect(pricingChanged(base, { ...base, call_for_price: true })).toBe(true);
    expect(pricingChanged(base, { ...base, price_updated_at: "2026-12-31T00:00:00Z" })).toBe(true);
    expect(pricingChanged({ ...base, cost_amount: 4000 }, { ...base, cost_amount: 4100 })).toBe(
      true,
    );
  });
});
