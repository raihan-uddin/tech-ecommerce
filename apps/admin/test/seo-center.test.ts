import { emptySeoTemplates } from "@technova/clients/seo-templates";
import { describe, expect, it } from "vitest";
import {
  blockedOf,
  isRedirectBody,
  isRobotsBody,
  isTemplatesBody,
  redirectBody,
  redirectProblem,
  templatesHaveProblem,
  templatesOf,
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
      settings: false,
    });
    expect(seoRights(["content.view", "content.publish"])).toEqual({
      view: true,
      publish: true,
      catalogue: false,
      settings: true,
    });
    // The settings route also takes settings.edit for templates and crawlers.
    expect(seoRights(["content.view", "settings.edit"]).settings).toBe(true);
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

// Slice 2 (issue 587): the pass-through's body checks and the Add redirect form.
function withoutHome(): Record<string, unknown> {
  const t: Record<string, unknown> = { ...emptySeoTemplates() };
  delete t.home;
  return t;
}

describe("isTemplatesBody", () => {
  const full = () => ({ value: emptySeoTemplates() });
  it("takes every page type with both fields and languages, each a valid template", () => {
    const body = full();
    body.value.product.title.en = "{name} price in Bangladesh";
    expect(isTemplatesBody(body)).toBe(true);
  });
  it("refuses other shapes, unknown variables and stray braces", () => {
    const bad: unknown[] = [
      null,
      [],
      emptySeoTemplates(),
      { ...full(), base: null },
      { value: { ...emptySeoTemplates(), blog: { title: { en: "", bn: "" } } } },
      { value: withoutHome() },
    ];
    const unknownVar = full();
    unknownVar.value.product.title.en = "{brand} camera";
    const brace = full();
    brace.value.home.description.bn = "shop }";
    const number = full() as unknown as { value: { home: { title: { en: unknown } } } };
    number.value.home.title.en = 5;
    const extraLang = full() as unknown as { value: { home: { title: Record<string, string> } } };
    extraLang.value.home.title.fr = "";
    const long = full();
    long.value.home.title.en = "x".repeat(121);
    for (const b of [...bad, unknownVar, brace, number, extraLang, long]) {
      expect(isTemplatesBody(b), JSON.stringify(b)).toBe(false);
    }
  });
  it("fills a stored value in, and finds a template that cannot be saved", () => {
    const t = templatesOf({ product: { title: { en: "{name}" } }, junk: 1 });
    expect(t.product.title.en).toBe("{name}");
    expect(t.home.description.bn).toBe("");
    expect(templatesHaveProblem(t)).toBe(false);
    t.brand.title.en = "{name}";
    expect(templatesHaveProblem(t)).toBe(true);
  });
});

describe("isRobotsBody", () => {
  it("takes known crawler ids, each once", () => {
    expect(isRobotsBody({ value: { blocked: [] } })).toBe(true);
    expect(isRobotsBody({ value: { blocked: ["gptbot", "ccbot"] } })).toBe(true);
    for (const b of [
      { value: { blocked: ["gptbot", "gptbot"] } },
      { value: { blocked: ["somebot"] } },
      { value: { blocked: "gptbot" } },
      { value: { blocked: [], allow: [] } },
      { value: { blocked: [] }, extra: 1 },
      { blocked: [] },
    ]) {
      expect(isRobotsBody(b), JSON.stringify(b)).toBe(false);
    }
    expect(blockedOf({ blocked: ["ccbot", "nope", "gptbot"] })).toEqual(["gptbot", "ccbot"]);
  });
});

describe("redirects", () => {
  it("sends a move or a gone page, nothing else", () => {
    expect(redirectBody({ from: " /old ", to: "/new", type: "301" })).toEqual({
      from_path: "/old",
      to_path: "/new",
      type: "301",
    });
    expect(redirectBody({ from: "/old", to: "/left-over", type: "410" })).toEqual({
      from_path: "/old",
      type: "410",
    });
  });
  it("names the wrong field before sending", () => {
    expect(redirectProblem({ from: "/a", to: "/b", type: "301" })).toEqual({});
    expect(redirectProblem({ from: "https://x.example/a", to: "", type: "301" })).toEqual({
      from: "path",
      to: "need",
    });
    expect(redirectProblem({ from: "/a", to: "/a", type: "301" })).toEqual({ to: "same" });
    expect(redirectProblem({ from: "/a", to: "//evil", type: "301" })).toEqual({ to: "path" });
    expect(redirectProblem({ from: "/a?x=1", to: "", type: "410" })).toEqual({ from: "path" });
  });
  it("lets through the Add form's shape only", () => {
    expect(isRedirectBody({ from_path: "/a", to_path: "/b" })).toBe(true);
    expect(isRedirectBody({ from_path: "/a", to_path: "/b", type: "301" })).toBe(true);
    expect(isRedirectBody({ from_path: "/a", type: "410" })).toBe(true);
    for (const b of [
      { from_path: "/a" },
      { from_path: "/a", to_path: "/b", type: "410" },
      { from_path: "/a", to_path: "/b", type: "302" },
      { from_path: "a", to_path: "/b" },
      { from_path: "/a", to_path: "https://x.example/" },
      { from_path: "/a", to_path: "/b", id: "redir_1" },
      { from_path: `/${"x".repeat(500)}`, to_path: "/b" },
      [],
    ]) {
      expect(isRedirectBody(b), JSON.stringify(b)).toBe(false);
    }
  });
});
