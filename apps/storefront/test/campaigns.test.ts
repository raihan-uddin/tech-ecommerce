import { describe, expect, it } from "vitest";
import {
  CAMPAIGN_PRODUCTS_MAX,
  campaignDay,
  campaignItemListJsonLd,
  campaignProducts,
  liveCampaigns,
  ownText,
  secondsToNextChange,
  toCampaigns,
} from "../src/lib/catalog/campaigns.ts";
import { bannerLinkAllowed } from "../src/lib/catalog/hero.ts";
import type { CardProduct } from "../src/lib/catalog/products.ts";
import { campaignUrls, offersUrls } from "../src/lib/sitemap.ts";

// Campaign pages and the offers hub (issues 242-244): what the storefront makes of admin's
// `campaign_pages` and the dates.

const ORIGIN = "https://shop.example";
const DAY = 86_400_000;
const at = (iso: string) => Date.parse(iso);

const campaign = (slug: string, startsAt: string, endsAt: string, extra: object = {}) => ({
  slug,
  title: { en: `${slug} title`, bn: `${slug} শিরোনাম` },
  startsAt,
  endsAt,
  category: "wifi-camera",
  ...extra,
});
const ramadan = campaign("ramadan-2027", "2027-01-20T00:00:00+06:00", "2027-02-05T00:00:00+06:00");
const eid = campaign("eid-2027", "2027-02-17T00:00:00+06:00", "2027-03-07T00:00:00+06:00");
const winter = campaign("winter-2026", "2026-12-01T00:00:00+06:00", "2026-12-16T00:00:00+06:00");

const card = (id: string, over: Partial<CardProduct> = {}): CardProduct => ({
  id,
  path: `/${id}`,
  title: id,
  image: "https://media.shop.example/p.webp",
  price: 1000,
  stock: "in_stock",
  specs: [],
  noindex: false,
  perMetre: false,
  featured: false,
  createdAt: "2026-12-01T00:00:00Z",
  ...over,
});

describe("campaigns from the settings", () => {
  it("keeps published, valid campaigns; skips drafts and broken entries", () => {
    const list = toCampaigns({
      campaigns: [ramadan, { ...eid, enabled: false }, { slug: "broken" }],
    });
    expect(list.map((c) => c.slug)).toEqual(["ramadan-2027"]);
    expect(toCampaigns(null)).toEqual([]);
    expect(toCampaigns({})).toEqual([]);
  });

  it("live campaigns, the first to end first", () => {
    const list = toCampaigns({
      campaigns: [
        campaign("long", "2027-01-01T00:00:00+06:00", "2027-03-01T00:00:00+06:00"),
        ramadan,
        eid,
      ],
    });
    expect(liveCampaigns(list, at("2027-01-25T00:00:00Z")).map((c) => c.slug)).toEqual([
      "ramadan-2027",
      "long",
    ]);
    expect(liveCampaigns(list, at("2027-06-01T00:00:00Z"))).toEqual([]);
  });

  it("text only in its own language: no English intro on /bn", () => {
    expect(ownText({ en: "Night cameras" }, "bn")).toBeUndefined();
    expect(ownText({ en: "Night cameras", bn: " " }, "en")).toBe("Night cameras");
  });
});

describe("campaign products", () => {
  it("hand-picked first in their order, then the category's in stock first, each once", () => {
    const shown = campaignProducts(
      [card("b"), card("a")],
      [card("out", { stock: "out_of_stock" }), card("a"), card("c")],
    );
    expect(shown.map((p) => p.id)).toEqual(["b", "a", "c", "out"]);
    const many = Array.from({ length: CAMPAIGN_PRODUCTS_MAX + 5 }, (_, i) => card(`p${i}`));
    expect(campaignProducts([], many)).toHaveLength(CAMPAIGN_PRODUCTS_MAX);
  });
});

describe("campaign Offer markup (issue 244)", () => {
  const products = [
    card("sale", { price: 2950, compareAt: 3450 }),
    card("plain", { price: 1800 }),
    card("call", { price: null }),
  ];
  const offers = (now: number) =>
    campaignItemListJsonLd(ramadan, products, "en", ORIGIN, now).itemListElement.map(
      (e) => e.item.offers as Record<string, unknown>,
    );

  it("priceValidUntil = the campaign's last day, only on a real sale price while live", () => {
    const live = offers(at("2027-01-25T00:00:00Z"));
    expect(live).toHaveLength(2);
    expect(live[0]).toMatchObject({
      price: 2950,
      priceCurrency: "BDT",
      priceValidUntil: "2027-02-04",
    });
    expect(live[1]).not.toHaveProperty("priceValidUntil");
  });

  it("no priceValidUntil before the start or after the end", () => {
    for (const now of [at("2027-01-01T00:00:00Z"), at("2027-03-01T00:00:00Z")]) {
      for (const o of offers(now)) expect(o).not.toHaveProperty("priceValidUntil");
    }
  });

  it("each item is a Product with its page URL in the page's locale", () => {
    const list = campaignItemListJsonLd(ramadan, products, "bn", ORIGIN, 0);
    expect(list.numberOfItems).toBe(2);
    expect(list.itemListElement[0]!.item).toMatchObject({
      "@type": "Product",
      url: `${ORIGIN}/bn/sale`,
      offers: { availability: "https://schema.org/InStock" },
    });
  });
});

describe("campaign dates on the page (Asia/Dhaka, Latin digits)", () => {
  it("the end day is the last day of the campaign", () => {
    expect(campaignDay(ramadan.startsAt, "en")).toBe("20 January");
    expect(campaignDay(ramadan.endsAt, "en", { exclusiveEnd: true })).toBe("4 February");
    expect(campaignDay(ramadan.endsAt, "en", { exclusiveEnd: true, year: true })).toBe(
      "4 February 2027",
    );
    expect(campaignDay(ramadan.startsAt, "bn")).toMatch(/^20 /);
  });

  it("the product read expires at the next start or end; never once ended", () => {
    expect(secondsToNextChange(ramadan, at(ramadan.startsAt) - 60_000)).toBe(60);
    expect(secondsToNextChange(ramadan, at(ramadan.endsAt) - 1500)).toBe(2);
    expect(secondsToNextChange(ramadan, at(ramadan.endsAt))).toBeUndefined();
  });
});

describe("sitemap", () => {
  const list = toCampaigns({ campaigns: [ramadan, eid, winter] });

  it("campaign pages while live and 30 days after the end, in every locale; never upcoming", () => {
    const urls = (now: number) => campaignUrls(list, ORIGIN, ["en", "bn"], now).map((u) => u.loc);
    expect(urls(at("2027-01-25T00:00:00Z"))).toEqual([
      `${ORIGIN}/campaign/ramadan-2027`,
      `${ORIGIN}/bn/campaign/ramadan-2027`,
    ]);
    // 10 Jan: winter ended 25 days ago, Ramadan not started yet.
    expect(urls(at("2027-01-10T00:00:00Z"))).toEqual([
      `${ORIGIN}/campaign/winter-2026`,
      `${ORIGIN}/bn/campaign/winter-2026`,
    ]);
    expect(urls(at(winter.endsAt) + 30 * DAY)).toEqual([]);
  });

  it("the offers hub only while something runs", () => {
    expect(offersUrls(ORIGIN, ["en", "bn"], false)).toEqual([]);
    expect(offersUrls(ORIGIN, ["en"], true).map((u) => u.loc)).toEqual([`${ORIGIN}/offers`]);
  });
});

describe("home banner links to campaign pages", () => {
  const allowed = (link: string) =>
    bannerLinkAllowed(link, new Set(), new Set(), {}, () => false, new Set(["eid-2027"]));
  it("a published campaign page and the offers hub; not an unknown campaign", () => {
    expect(allowed("/campaign/eid-2027")).toBe(true);
    expect(allowed("/offers")).toBe(true);
    expect(allowed("/campaign/draft")).toBe(false);
    expect(allowed("/campaign/eid-2027/x")).toBe(false);
  });
});
