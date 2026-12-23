import { blockedUserAgents } from "@technova/clients/robots";
import { describe, expect, it } from "vitest";
import { filterEntries } from "../src/lib/catalog/filters.ts";
import { listingQuery } from "../src/lib/catalog/listing.ts";
import { CRAWL_BLOCKED_PARAMS, robotsRules } from "../src/lib/robots-rules.ts";

const rules = (blocked: string[] = []) =>
  robotsRules({ localePrefixes: ["", "/bn"], blockedUserAgents: blockedUserAgents(blocked) });

const star = (r: ReturnType<typeof rules>) =>
  (Array.isArray(r) ? r : [r]).find((g) => g.userAgent === "*")!;

describe("robots.txt rules (issue 520)", () => {
  it("disallows private pages in both locales and keeps the shop crawlable", () => {
    const g = star(rules());
    expect(g.allow).toBe("/");
    for (const p of ["/cart", "/checkout", "/account", "/search", "/bn/cart", "/bn/search"]) {
      expect(g.disallow).toContain(p);
    }
    expect(g.disallow).toContain("/api/");
    expect(g.disallow).toContain("/compare$");
    expect(g.disallow).toContain("/compare?");
    expect(g.disallow).not.toContain("/compare/");
  });

  it("disallows shared packages /b/ in both locales, never /b alone (it would block /brands; issue 600)", () => {
    const g = star(rules());
    expect(g.disallow).toContain("/b/");
    expect(g.disallow).toContain("/bn/b/");
    expect(g.disallow).not.toContain("/b");
  });

  it("disallows every parameter the filter and listing links write, and never ?page=", () => {
    const g = star(rules());
    const patterns = g.disallow as string[];
    const covered = (key: string) =>
      patterns.some((d) => {
        const p = d.replace("/*?*", "");
        return p.endsWith("=") ? `${key}=` === p : key.startsWith(p);
      });
    const keys = new Set<string>([
      ...filterEntries({
        brands: ["dahua"],
        attrs: { resolution_mp: ["4"] },
        price: { min: 1000, max: 5000 },
      }).map(([k]) => k),
      ...new URLSearchParams(
        listingQuery({ sort: "price_asc", limit: 40, inStock: true, view: "list" }),
      ).keys(),
      "utm_source",
    ]);
    expect(keys.size).toBeGreaterThan(5);
    for (const k of keys) expect([k, covered(k)]).toEqual([k, true]);
    expect(covered("page")).toBe(false);
    expect(CRAWL_BLOCKED_PARAMS).not.toContain("page");
  });

  it("blocks only the crawlers switched off, in one group", () => {
    expect(rules()).toHaveLength(1);
    expect(rules(["gptbot", "ccbot", "unknown"])).toContainEqual({
      userAgent: ["GPTBot", "CCBot"],
      disallow: "/",
    });
  });
});
