import { describe, expect, it } from "vitest";
import {
  campaignInSitemap,
  campaignIndexable,
  campaignPagesSchema,
  campaignState,
  CAMPAIGNS_MAX,
  ENDED_SITEMAP_DAYS,
  fromDhakaLocal,
  lastDhakaDay,
  toDhakaLocal,
} from "../src/campaign-pages.ts";
import { validateSetting } from "../src/settings.ts";

const DAY = 86_400_000;
// Ramadan banners: 20 Jan to 4 Feb 2027, Dhaka time (docs/campaign-calendar.md).
const ramadan = {
  slug: "ramadan-2027",
  title: { en: "Ramadan nights", bn: "রমজানের রাত" },
  startsAt: "2027-01-20T00:00:00+06:00",
  endsAt: "2027-02-05T00:00:00+06:00",
  category: "ip-camera",
};
const at = (iso: string) => Date.parse(iso);

describe("campaign pages setting (issues 242, 244)", () => {
  it("accepts a themed campaign without any discount; products default to none", () => {
    const r = campaignPagesSchema.safeParse({ campaigns: [ramadan] });
    expect(r.success).toBe(true);
    expect(r.data?.campaigns[0]).toMatchObject({ enabled: true, products: [] });
    expect(validateSetting("campaign_pages", { campaigns: [] }).ok).toBe(true);
    expect(validateSetting("campaign_pages", {}).ok).toBe(true);
  });

  it("refuses an end before the start, no products, a bad slug, a twice-used slug, unknown fields", () => {
    const bad = (c: object) =>
      campaignPagesSchema.safeParse({ campaigns: [{ ...ramadan, ...c }] }).success;
    expect(bad({ endsAt: ramadan.startsAt })).toBe(false);
    expect(bad({ category: undefined })).toBe(false);
    expect(bad({ category: undefined, products: ["hik-ds-2cd1023"] })).toBe(true);
    expect(bad({ slug: "Ramadan 2027" })).toBe(false);
    expect(bad({ slug: "-ramadan" })).toBe(false);
    expect(bad({ discount: 10 })).toBe(false);
    expect(bad({ title: { en: "Only English" } })).toBe(false);
    expect(bad({ image: "http://elsewhere.example/a.jpg" })).toBe(false);
    expect(campaignPagesSchema.safeParse({ campaigns: [ramadan, ramadan] }).success).toBe(false);
    expect(
      campaignPagesSchema.safeParse({
        campaigns: Array.from({ length: CAMPAIGNS_MAX + 1 }, (_, i) => ({
          ...ramadan,
          slug: `c-${i}`,
        })),
      }).success,
    ).toBe(false);
  });
});

describe("campaign dates (Asia/Dhaka)", () => {
  it("upcoming before the start, live from the start, ended from the end", () => {
    expect(campaignState(ramadan, at("2027-01-19T17:59:59Z"))).toBe("upcoming");
    // Midnight 20 Jan in Dhaka is 18:00 UTC on 19 Jan.
    expect(campaignState(ramadan, at("2027-01-19T18:00:00Z"))).toBe("live");
    expect(campaignState(ramadan, at("2027-02-04T17:59:59Z"))).toBe("live");
    expect(campaignState(ramadan, at("2027-02-04T18:00:00Z"))).toBe("ended");
  });

  it("noindex until the start; in the sitemap while live and for a while after the end", () => {
    const end = at(ramadan.endsAt);
    expect(campaignIndexable(ramadan, at(ramadan.startsAt) - 1)).toBe(false);
    expect(campaignInSitemap(ramadan, at(ramadan.startsAt) - 1)).toBe(false);
    expect(campaignIndexable(ramadan, at(ramadan.startsAt))).toBe(true);
    expect(campaignInSitemap(ramadan, end - 1)).toBe(true);
    // Ended: still indexable (the URL keeps its rankings), out of the sitemap after 30 days.
    expect(campaignIndexable(ramadan, end + 365 * DAY)).toBe(true);
    expect(campaignInSitemap(ramadan, end + ENDED_SITEMAP_DAYS * DAY - 1)).toBe(true);
    expect(campaignInSitemap(ramadan, end + ENDED_SITEMAP_DAYS * DAY)).toBe(false);
  });

  it("admin date fields are Dhaka time whatever the browser's zone", () => {
    expect(fromDhakaLocal("2027-01-20T00:00")).toBe("2027-01-19T18:00:00.000Z");
    expect(toDhakaLocal("2027-01-19T18:00:00.000Z")).toBe("2027-01-20T00:00");
    expect(toDhakaLocal(ramadan.endsAt)).toBe("2027-02-05T00:00");
    expect(fromDhakaLocal("")).toBeUndefined();
    expect(toDhakaLocal(undefined)).toBe("");
  });

  it("priceValidUntil is the last Dhaka day before the end", () => {
    // Ends at midnight 5 Feb: the last day prices hold is 4 Feb.
    expect(lastDhakaDay(ramadan.endsAt)).toBe("2027-02-04");
    expect(lastDhakaDay("2027-03-06T23:59:00+06:00")).toBe("2027-03-06");
    // 20:00 UTC on 6 Mar is 02:00 on 7 Mar in Dhaka.
    expect(lastDhakaDay("2027-03-06T20:00:00Z")).toBe("2027-03-07");
  });
});
