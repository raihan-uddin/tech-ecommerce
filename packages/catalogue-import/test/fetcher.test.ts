// Compliance guards for photo sourcing (#645 review B1–B3): no network, all requests faked.
import { describe, expect, it } from "vitest";
import { GuardedFetcher, isClientHost, robotsAllows, type FetcherOptions } from "../src/photos.ts";

type Route = { status: number; body?: string; location?: string } | "network-error";

function fake(routes: Record<string, Route>, over: Partial<FetcherOptions> = {}) {
  const calls: string[] = [];
  const sleeps: number[] = [];
  let now = 0;
  const fetcher = new GuardedFetcher({
    clientDomains: ["shop.example"],
    blockedHosts: new Set(),
    pauseMs: 1500,
    get: async (url) => {
      calls.push(url);
      const r = routes[url] ?? { status: 404 };
      if (r === "network-error") throw new Error("ECONNRESET");
      return new Response(r.body ?? "", {
        status: r.status,
        headers: r.location ? { location: r.location } : {},
      });
    },
    sleep: async (ms) => {
      sleeps.push(ms);
      now += ms;
    },
    ...over,
  });
  return { fetcher, calls, sleeps, now: () => now };
}

describe("B1: never the client's own website", () => {
  it("matches the domain and its subdomains only", () => {
    expect(isClientHost("shop.example", ["shop.example"])).toBe(true);
    expect(isClientHost("www.shop.example", ["shop.example"])).toBe(true);
    expect(isClientHost("cdn.shop.example.", ["www.shop.example"])).toBe(true);
    expect(isClientHost("notshop.example", ["shop.example"])).toBe(false);
  });

  it("refuses before any request, also when a redirect leads there", async () => {
    const direct = fake({});
    expect(await direct.fetcher.get("https://www.shop.example/p/1")).toMatchObject({
      ok: false,
      status: "client_domain",
    });
    expect(direct.calls).toEqual([]);

    const viaRedirect = fake({
      "https://maker.example/p/1": { status: 301, location: "https://shop.example/p/1" },
    });
    expect(await viaRedirect.fetcher.get("https://maker.example/p/1")).toMatchObject({
      ok: false,
      status: "client_domain",
    });
    expect(viaRedirect.calls).not.toContain("https://shop.example/p/1");
  });
});

describe("B2: robots.txt per RFC 9309", () => {
  it("4xx robots.txt allows everything", async () => {
    const f = fake({ "https://maker.example/p": { status: 200, body: "ok" } });
    expect((await f.fetcher.get("https://maker.example/p")).ok).toBe(true);
  });

  it("5xx or a network error disallows everything", async () => {
    const five = fake({ "https://maker.example/robots.txt": { status: 503 } });
    expect(await five.fetcher.get("https://maker.example/p")).toMatchObject({
      ok: false,
      status: "robots_disallowed",
    });
    expect(five.calls).toEqual(["https://maker.example/robots.txt"]);
    const net = fake({ "https://maker.example/robots.txt": "network-error" });
    expect((await net.fetcher.get("https://maker.example/p")).ok).toBe(false);
  });

  it("matches on pathname + search", async () => {
    const f = fake({
      "https://maker.example/robots.txt": { status: 200, body: "User-agent: *\nDisallow: /*?q=\n" },
      "https://maker.example/p": { status: 200 },
    });
    expect((await f.fetcher.get("https://maker.example/p?q=1")).ok).toBe(false);
    expect((await f.fetcher.get("https://maker.example/p")).ok).toBe(true);
  });

  it("uses only the most specific group and never an empty user-agent", () => {
    const ours = "User-agent: technova-catalogue-import\nAllow: /\n\nUser-agent: *\nDisallow: /\n";
    expect(robotsAllows(ours, "/p")).toBe(true);
    const notMerged = "User-agent: technova\nDisallow: /a\n\nUser-agent: *\nDisallow: /b\n";
    expect(robotsAllows(notMerged, "/b")).toBe(true);
    expect(robotsAllows(notMerged, "/a")).toBe(false);
    const empty = "User-agent:\nDisallow: /\n";
    expect(robotsAllows(empty, "/p")).toBe(true);
  });

  it("checks robots.txt for every redirect hop and stops after 3", async () => {
    const f = fake({
      "https://maker.example/p": { status: 302, location: "https://img.example/x" },
      "https://img.example/robots.txt": { status: 200, body: "User-agent: *\nDisallow: /\n" },
    });
    expect(await f.fetcher.get("https://maker.example/p")).toMatchObject({
      ok: false,
      status: "robots_disallowed",
    });
    expect(f.calls).not.toContain("https://img.example/x");

    const loop = fake({
      "https://a.example/1": { status: 301, location: "/2" },
      "https://a.example/2": { status: 301, location: "/3" },
      "https://a.example/3": { status: 301, location: "/4" },
      "https://a.example/4": { status: 301, location: "/5" },
    });
    expect(await loop.fetcher.get("https://a.example/1")).toMatchObject({
      ok: false,
      status: "redirect_limit",
    });
  });
});

describe("B3 and politeness", () => {
  it("refuses a host already recorded as blocked, without any request", async () => {
    const f = fake({}, { blockedHosts: new Set(["www.maker.example"]) });
    expect(await f.fetcher.get("https://www.maker.example/p")).toMatchObject({
      ok: false,
      status: "blocked_host",
    });
    expect(f.calls).toEqual([]);
  });

  it("refuses every subdomain of a blocked domain, without any request", async () => {
    const f = fake({}, { blockedHosts: new Set(["maker.example"]) });
    expect(await f.fetcher.get("https://assets.maker.example/i/a.png")).toMatchObject({
      ok: false,
      status: "blocked_host",
    });
    expect(f.calls).toEqual([]);
  });

  it("caches robots.txt per host and pauses before every request, robots.txt included", async () => {
    const f = fake({
      "https://maker.example/robots.txt": { status: 200, body: "" },
      "https://maker.example/a": { status: 200 },
      "https://maker.example/b": { status: 200 },
    });
    await f.fetcher.get("https://maker.example/a");
    await f.fetcher.get("https://maker.example/b");
    expect(f.calls).toEqual([
      "https://maker.example/robots.txt",
      "https://maker.example/a",
      "https://maker.example/b",
    ]);
    // first request goes at once; each later one waits for the pause
    expect(f.sleeps.length).toBe(2);
  });
});
