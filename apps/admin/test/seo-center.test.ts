import { describe, expect, it } from "vitest";
import {
  dhakaDay,
  feedLinks,
  productSeoHref,
  reportState,
  sendRefusal,
  sentToday,
  seoRights,
} from "../src/lib/seo-center.ts";

// SEO & growth (issue 587).
describe("seoRights", () => {
  it("reads with content.view, acts with content.publish, lists products with catalogue.view", () => {
    expect(seoRights(["content.view", "catalogue.view"])).toEqual({
      view: true,
      publish: false,
      catalogue: true,
    });
    expect(seoRights(["content.view", "content.publish"])).toEqual({
      view: true,
      publish: true,
      catalogue: false,
    });
    expect(seoRights(["catalogue.view"]).view).toBe(false);
  });
});

describe("reportState", () => {
  it("tells a report that never ran from one that did not finish", () => {
    expect(reportState(undefined)).toBe("never");
    expect(reportState({ last_outcome: "never", complete: false })).toBe("never");
    expect(reportState({ last_outcome: "failed", complete: true })).toBe("unfinished");
    expect(reportState({ last_outcome: "incomplete", complete: false })).toBe("unfinished");
    expect(reportState({ last_outcome: "success", complete: false })).toBe("unfinished");
    expect(reportState({ last_outcome: "success", complete: true })).toBe("done");
  });
});

describe("sentToday", () => {
  const log = { day: "2027-01-02", count: 14, last_at: "", last_status: 200, last_urls: 3 };
  it("counts the Dhaka day: past 18:00 UTC it is the next day there", () => {
    expect(dhakaDay(new Date("2027-01-01T18:30:00Z"))).toBe("2027-01-02");
    expect(sentToday(log, new Date("2027-01-01T18:30:00Z"))).toBe(14);
    expect(sentToday(log, new Date("2027-01-01T17:30:00Z"))).toBe(0);
    expect(sentToday(null, new Date())).toBe(0);
  });
});

describe("feedLinks", () => {
  it("links the feed files of a plain http(s) address only", () => {
    expect(feedLinks("https://shop.example/")).toEqual({
      google: "https://shop.example/feeds/google.xml",
      meta: "https://shop.example/feeds/meta.csv",
    });
    for (const bad of [null, "", "javascript:alert(1)", "https://u:p@shop.example", "not a url"]) {
      expect(feedLinks(bad), String(bad)).toBeNull();
    }
  });
});

describe("productSeoHref and sendRefusal", () => {
  it("opens the product's SEO card", () => {
    expect(productSeoHref("prod_1")).toBe("/catalogue/products/prod_1#seo");
  });
  it("says why Send all pages was refused", () => {
    expect(sendRefusal(429, true)).toBe("wait");
    expect(sendRefusal(409, true)).toBe("busy");
    expect(sendRefusal(409, false)).toBe("off");
    expect(sendRefusal(502, true)).toBe("sitemap");
    expect(sendRefusal(403, true)).toBe("forbidden");
    expect(sendRefusal(500, true)).toBe("error");
  });
});
