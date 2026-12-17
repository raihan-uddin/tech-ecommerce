import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { CONNECTORS } from "../../modules/integrations/catalog";
import { INTEGRATIONS_MODULE } from "../../modules/integrations";
import { SELF_AUDITED } from "../audit/core-writes";
import { findRule, matches } from "../rbac/route-table";
import {
  authorizeUrl,
  collectMetrics,
  defaultProperty,
  exchangeAuthCode,
  finishOauth,
  httpOrigin,
  keywordPositions,
  metricsWindow,
  normalizeGbpMap,
  normalizeKeywords,
  oauthHmacKey,
  parseIndexed,
  parseQueryRows,
  parseSearchAnalytics,
  parseVerification,
  readOauthState,
  signOauthState,
  topQueries,
  type SeoMetrics,
} from "../seo-metrics";
import { config as jobConfig } from "../../jobs/seo-metrics";

const REFRESH = "refresh-token-fixture";
const SECRET = "client-secret-fixture";
const ACCESS = "access-token-fixture";

const previous = (over: Partial<SeoMetrics> = {}): SeoMetrics => ({
  generated_at: "2026-12-01T00:00:00.000Z",
  complete: true,
  last_outcome: "success",
  last_run_at: "2026-12-01T00:00:00.000Z",
  clicks_28d: 42,
  impressions_28d: 100,
  avg_position: 3,
  indexed: 7,
  top_queries: [],
  keywords: [{ keyword: "old", impressions: 5, position: 3 }],
  bing_connected: false,
  showrooms: [],
  ...over,
});

describe("search metrics (issue 587)", () => {
  it("keeps the OAuth state for ten minutes and rejects a tampered or expired one", () => {
    const key = "technova-local-dev-only";
    const exp = Date.now() + 60_000;
    const state = signOauthState("search_console", exp, key);
    expect(readOauthState(state, key, exp - 1)).toBe("search_console");
    expect(readOauthState(state, key, exp + 1)).toBeNull();
    const flipped = state.slice(0, -1) + (state.endsWith("a") ? "b" : "a");
    expect(readOauthState(flipped, key)).toBeNull();
    expect(readOauthState(state, "other-key")).toBeNull();
  });

  it("puts the client id on the Google sign-in URL and leaves the secret and refresh token off it", () => {
    const url = authorizeUrl({
      clientId: "client-id-fixture",
      redirectUri: "http://127.0.0.1:9000/admin/seo/oauth/search-console/callback",
      scope: "https://www.googleapis.com/auth/webmasters.readonly",
      state: "state-fixture",
    });
    expect(url.startsWith("https://accounts.google.com/o/oauth2/v2/auth?")).toBe(true);
    expect(url).toContain("client_id=client-id-fixture");
    expect(url).not.toContain("client_secret");
    expect(url).not.toContain("refresh");
    expect(url).not.toContain(SECRET);
    expect(url).not.toContain(REFRESH);
  });

  it("uses the last 28 Dhaka dates ending yesterday", () => {
    const window = metricsWindow(new Date("2026-12-18T03:00:00.000Z"));
    expect(window).toEqual({ startDate: "2026-11-20", endDate: "2026-12-17" });
  });

  it("trims, dedupes and caps the keyword list at 50", () => {
    expect(normalizeKeywords(["  CCTV ", "cctv", "", "  "])).toEqual(["CCTV"]);
    const many = Array.from({ length: 51 }, (_, i) => `word${i}`);
    const kept = normalizeKeywords(many);
    expect(kept).toHaveLength(50);
    expect(kept.at(-1)).toBe("word49");
  });

  it("keeps only showroom ids that exist and location resources", () => {
    expect(
      normalizeGbpMap(
        {
          locations: [
            { id: "0", location: "locations/abc" },
            { id: "0", location: "locations/dup" },
            { id: "9", location: "locations/nope" },
            { id: "1", location: "not-a-location" },
            { id: "1", location: "locations/ok_1" },
          ],
        },
        ["0", "1"],
      ),
    ).toEqual({
      locations: [
        { id: "0", location: "locations/abc" },
        { id: "1", location: "locations/ok_1" },
      ],
    });
  });

  it("reads Search Console totals that have no query key", () => {
    expect(parseSearchAnalytics({ rows: [{ clicks: 3, impressions: 8, position: 4.2 }] })).toEqual({
      clicks: 3,
      impressions: 8,
      position: 4.2,
    });
    expect(parseSearchAnalytics({ rows: [{ clicks: 0, impressions: 0, position: 0 }] })).toEqual({
      clicks: 0,
      impressions: 0,
      position: null,
    });
  });

  it("says a keyword with no impressions has no position", () => {
    const rows = parseQueryRows({
      rows: [
        { keys: ["cctv camera"], clicks: 1, impressions: 2, position: 5 },
        { keys: ["zero"], clicks: 0, impressions: 0, position: 1 },
      ],
    });
    expect(keywordPositions(["Cctv Camera", "missing", "zero"], rows)).toEqual([
      { keyword: "Cctv Camera", impressions: 2, position: 5 },
      { keyword: "missing", impressions: 0, position: null },
      { keyword: "zero", impressions: 0, position: null },
    ]);
  });

  it("keeps the ten queries with the most clicks", () => {
    const rows = Array.from({ length: 12 }, (_, i) => ({
      query: `q${i}`,
      clicks: i,
      impressions: 1,
      position: 1,
    }));
    expect(topQueries(rows).map((row) => row.query)).toEqual([
      "q11",
      "q10",
      "q9",
      "q8",
      "q7",
      "q6",
      "q5",
      "q4",
      "q3",
      "q2",
    ]);
  });

  it("sums indexed counts given as strings or numbers", () => {
    expect(parseIndexed({ sitemap: [{ contents: [{ indexed: "3" }, { indexed: 2 }] }] })).toBe(5);
    expect(parseIndexed({})).toBeNull();
  });

  it("treats a completed Business Profile verification as verified", () => {
    expect(parseVerification({ verifications: [{ state: "COMPLETED" }] })).toBe("verified");
    expect(parseVerification({ verifications: [{ state: "VERIFIED" }] })).toBe("verified");
    expect(parseVerification({ verifications: [{ state: "PENDING" }] })).toBe("pending");
  });

  it("refuses a redirect origin that carries a username or password", () => {
    expect(httpOrigin("http://user:pass@127.0.0.1:9000/admin")).toBeNull();
    expect(httpOrigin("ftp://127.0.0.1")).toBeNull();
    expect(httpOrigin("http://127.0.0.1:9000/app")).toBe("http://127.0.0.1:9000");
    expect(defaultProperty("https://shop.example")).toBe("https://shop.example/");
    expect(defaultProperty(null)).toBeNull();
    expect(oauthHmacKey({ NODE_ENV: "production" })).toBeNull();
    expect(oauthHmacKey({ NODE_ENV: "test" })).toBe("technova-local-dev-only");
  });

  it("marks the new connector secrets and leaves the client id plain", () => {
    const secretKeys = (slug: "search_console" | "bing_webmaster" | "business_profile") =>
      CONNECTORS[slug]!.fields.filter((field) => field.secret).map((field) => field.key);
    expect(secretKeys("search_console")).toEqual(["client_secret", "refresh_token"]);
    expect(
      CONNECTORS.search_console!.fields.find((field) => field.key === "client_id")!.secret,
    ).toBeUndefined();
    expect(secretKeys("bing_webmaster")).toEqual(["api_key"]);
    expect(secretKeys("business_profile")).toEqual(["client_secret", "refresh_token"]);
  });

  it("talks to Google with a bearer token and keeps the previous numbers when Google refuses", async () => {
    const calls: { url: string; method: string; auth: string }[] = [];
    const fetchFn = jest.fn(async (url: string | URL, init?: RequestInit) => {
      const href = String(url);
      const headers = init?.headers as Record<string, string> | undefined;
      calls.push({ url: href, method: init?.method ?? "GET", auth: headers?.authorization ?? "" });
      expect(href).not.toContain(REFRESH);
      expect(href).not.toContain(SECRET);
      expect(new URL(href).host).toMatch(/googleapis\.com$/);
      if (href === "https://oauth2.googleapis.com/token") {
        expect(String(init?.body)).toContain(REFRESH);
        return { ok: true, status: 200, json: async () => ({ access_token: ACCESS }) };
      }
      if (href.includes("/searchAnalytics/query") && !String(init?.body).includes("dimensions")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ rows: [{ clicks: 4, impressions: 10, position: 2.5 }] }),
        };
      }
      if (href.includes("/searchAnalytics/query")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            rows: [{ keys: ["cctv"], clicks: 4, impressions: 10, position: 2.5 }],
          }),
        };
      }
      if (href.endsWith("/sitemaps")) {
        expect(init?.method).toBeUndefined();
        return { ok: false, status: 500, json: async () => ({ error: REFRESH }) };
      }
      if (href.startsWith("https://mybusinessverifications.googleapis.com/")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ verifications: [{ state: "COMPLETED" }] }),
        };
      }
      throw new Error(`unexpected ${href}`);
    });

    const now = new Date("2026-12-18T03:00:00.000Z");
    const login = { clientId: "client-id-fixture", clientSecret: SECRET, refreshToken: REFRESH };
    const ok = await collectMetrics({
      fetchFn: fetchFn as unknown as typeof fetch,
      now,
      gsc: { ...login, property: "https://shop.example/" },
      gbpToken: login,
      bingConnected: true,
      keywords: ["cctv"],
      showrooms: [{ id: "0", name: "Showroom" }],
      locations: [{ id: "0", location: "locations/abc" }],
      previous: previous(),
    });
    expect(ok.clicks_28d).toBe(4);
    expect(ok.indexed).toBe(7);
    expect(ok.keywords).toEqual([{ keyword: "cctv", impressions: 10, position: 2.5 }]);
    expect(ok.showrooms[0]?.status).toBe("verified");
    expect(ok.bing_connected).toBe(true);
    expect(calls.some((call) => call.url.includes("bing.com"))).toBe(false);
    expect(calls.some((call) => call.url.includes("sitemaps.submit"))).toBe(false);
    for (const call of calls) {
      if (call.url === "https://oauth2.googleapis.com/token") continue;
      expect(call.auth).toBe(`Bearer ${ACCESS}`);
    }
    expect(JSON.stringify(ok)).not.toContain(REFRESH);
    expect(JSON.stringify(ok)).not.toContain(SECRET);

    const refused = jest.fn(async () => ({
      ok: false,
      status: 401,
      json: async () => ({ error: REFRESH, access_token: ACCESS }),
    }));
    const kept = await collectMetrics({
      fetchFn: refused as unknown as typeof fetch,
      now,
      gsc: { ...login, property: "https://shop.example/" },
      gbpToken: null,
      bingConnected: false,
      keywords: ["new keyword"],
      showrooms: [],
      locations: [],
      previous: previous(),
    });
    expect(kept.clicks_28d).toBe(42);
    expect(kept.keywords).toEqual([{ keyword: "old", impressions: 5, position: 3 }]);
    expect(kept.last_outcome).toBe("failed");
    expect(JSON.stringify(kept)).not.toContain(REFRESH);
    expect(JSON.stringify(kept)).not.toContain(ACCESS);
  });

  it("does not call Bing, and clears Search Console numbers when that account is disconnected", async () => {
    const fetchFn = jest.fn(async () => {
      throw new Error("a search engine was called");
    });
    const next = await collectMetrics({
      fetchFn: fetchFn as unknown as typeof fetch,
      now: new Date("2026-12-18T03:00:00.000Z"),
      gsc: null,
      gbpToken: null,
      bingConnected: true,
      keywords: ["cctv"],
      showrooms: [{ id: "0", name: "Showroom" }],
      locations: [],
      previous: previous(),
    });
    expect(fetchFn).not.toHaveBeenCalled();
    expect(next.bing_connected).toBe(true);
    expect(next.clicks_28d).toBeNull();
    expect(next.keywords).toEqual([{ keyword: "cctv", impressions: 0, position: null }]);
    expect(next.showrooms[0]?.status).toBe("not_connected");
    expect(next.last_outcome).toBe("success");
  });

  it("exchanges the code at Google's token host and does not repeat a refused body", async () => {
    const fetchFn = jest.fn(async (url: string | URL, init?: RequestInit) => {
      expect(String(url)).toBe("https://oauth2.googleapis.com/token");
      expect(String(url)).not.toContain(SECRET);
      expect(String(init?.body)).toContain("auth-code-fixture");
      return { ok: false, status: 400, json: async () => ({ error: SECRET }) };
    });
    await expect(
      exchangeAuthCode({
        code: "auth-code-fixture",
        clientId: "client-id-fixture",
        clientSecret: SECRET,
        redirectUri: "http://127.0.0.1:9000/cb",
        fetchFn: fetchFn as unknown as typeof fetch,
      }),
    ).rejects.toThrow("Google did not accept the saved sign-in.");
  });

  it("redacts a token if the sign-in exchange throws one", async () => {
    const warnings: string[] = [];
    const container = {
      resolve(key: string) {
        if (key === ContainerRegistrationKeys.LOGGER) {
          return { warn: (message: string) => warnings.push(message) };
        }
        if (key === INTEGRATIONS_MODULE) {
          return {
            getRow: async () => ({
              id: "intc_test",
              slug: "search_console",
              settings: { client_id: "client-id-fixture", client_secret: SECRET },
              credentials: null,
              last_test_at: null,
              last_test_ok: null,
              last_test_message: null,
            }),
          };
        }
        throw new Error(`unexpected resolve ${key}`);
      },
    } as unknown as MedusaContainer;
    const state = signOauthState("search_console", Date.now() + 60_000, "technova-local-dev-only");
    const path = await finishOauth(
      container,
      "search-console",
      { code: "auth-code-fixture", state },
      (async () => {
        throw new Error(`rejected ${REFRESH}`);
      }) as unknown as typeof fetch,
      { user_id: "user_1", role: "content_seo" },
      { NODE_ENV: "test", BACKEND_PUBLIC_URL: "http://127.0.0.1:9000" },
    );
    expect(path).toBe("/app/seo");
    expect(warnings).toEqual(["[seo] oauth callback failed: rejected"]);
    expect(warnings.join(" ")).not.toContain(REFRESH);
  });

  it("publishes the refresh and the settings, and only views the snapshot", () => {
    expect(findRule("GET", "/admin/seo/metrics")?.need).toEqual({ all: ["content.view"] });
    expect(findRule("POST", "/admin/seo/metrics/run")?.need).toEqual({ all: ["content.publish"] });
    expect(findRule("POST", "/admin/seo/metrics/settings")?.need).toEqual({
      all: ["content.publish"],
    });
    expect(findRule("GET", "/admin/seo/oauth/search-console/start")?.need).toEqual({
      all: ["content.publish"],
    });
    expect(findRule("GET", "/admin/seo/oauth/business-profile/callback")?.need).toEqual({
      all: ["content.publish"],
    });
    expect(findRule("POST", "/admin/seo/metrics")).toBeUndefined();
    expect(SELF_AUDITED.some((path) => matches(path, "/admin/seo/metrics/run"))).toBe(true);
    expect(SELF_AUDITED.some((path) => matches(path, "/admin/seo/metrics/settings"))).toBe(true);
    expect(
      SELF_AUDITED.some((path) => matches(path, "/admin/seo/oauth/search-console/callback")),
    ).toBe(false);
    expect(jobConfig).toEqual({ name: "seo-metrics", schedule: "0 22 * * *" });
  });
});
