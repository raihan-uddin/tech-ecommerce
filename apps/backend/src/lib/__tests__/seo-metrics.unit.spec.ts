import { generateKeyPairSync, createVerify } from "node:crypto";
import { CONNECTORS } from "../../modules/integrations/catalog";
import { SELF_AUDITED } from "../audit/core-writes";
import { findRule, matches } from "../rbac/route-table";
import {
  PROPERTY,
  RUN_COOLDOWN_MS,
  collectMetrics,
  cooldownLeft,
  defaultProperty,
  httpOrigin,
  keywordPositions,
  metricsWindow,
  normalizeGbpMap,
  normalizeKeywords,
  parseIndexed,
  parseQueryRows,
  parseSearchAnalytics,
  parseServiceAccount,
  serviceAccountAssertion,
  showroomIds,
  topQueries,
  type SeoMetrics,
} from "../seo-metrics";
import { config as jobConfig } from "../../jobs/seo-metrics";

const ACCESS = "access-token-fixture";
const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const PEM = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
const EMAIL = "metrics@fixture-project.iam.gserviceaccount.com";
const KEY_JSON = JSON.stringify({
  type: "service_account",
  client_email: EMAIL,
  private_key: PEM,
  token_uri: "https://attacker.example/token",
});
const account = parseServiceAccount(KEY_JSON)!;
const PEM_BODY = PEM.split("\n")[1]!;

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
  it("reads only a service account key, and signs a read-only request for Google's token host", () => {
    expect(account.clientEmail).toBe(EMAIL);
    expect(parseServiceAccount("not json")).toBeNull();
    expect(
      parseServiceAccount(
        JSON.stringify({ type: "authorized_user", client_email: EMAIL, private_key: PEM }),
      ),
    ).toBeNull();
    expect(
      parseServiceAccount(
        JSON.stringify({ type: "service_account", client_email: "x", private_key: PEM }),
      ),
    ).toBeNull();
    expect(
      parseServiceAccount(
        JSON.stringify({ type: "service_account", client_email: EMAIL, private_key: "abc" }),
      ),
    ).toBeNull();

    const now = new Date("2026-12-18T03:00:00.000Z");
    const jwt = serviceAccountAssertion(account, now);
    const [header, claims, signature] = jwt.split(".");
    const verify = createVerify("RSA-SHA256").update(`${header}.${claims}`);
    expect(verify.verify(publicKey, signature!, "base64url")).toBe(true);
    expect(JSON.parse(Buffer.from(header!, "base64url").toString())).toEqual({
      alg: "RS256",
      typ: "JWT",
    });
    const body = JSON.parse(Buffer.from(claims!, "base64url").toString());
    expect(body).toEqual({
      iss: EMAIL,
      scope: "https://www.googleapis.com/auth/webmasters.readonly",
      aud: "https://oauth2.googleapis.com/token",
      iat: now.getTime() / 1000,
      exp: now.getTime() / 1000 + 3600,
    });
    expect(jwt).not.toContain(PEM_BODY);
  });

  it("keeps the key secret in the connector, accepts only a service account, and has no Business Profile connector", () => {
    const fields = CONNECTORS.search_console!.fields;
    expect(fields.map((field) => field.key)).toEqual(["service_account_json", "property"]);
    expect(fields.find((field) => field.key === "service_account_json")!.secret).toBe(true);
    const keyField = fields.find((field) => field.key === "service_account_json")!;
    expect(keyField.schema.safeParse(KEY_JSON).success).toBe(true);
    expect(keyField.schema.safeParse('{"refresh_token":"abc"}').success).toBe(false);
    expect(CONNECTORS.business_profile).toBeUndefined();
    expect(
      CONNECTORS.bing_webmaster!.fields.filter((field) => field.secret).map((f) => f.key),
    ).toEqual(["api_key"]);
  });

  it("takes a property as sc-domain:<host> or https://<host>/ only", () => {
    for (const ok of [
      "sc-domain:shop.example",
      "https://shop.example/",
      "https://www.shop.example:8443/",
    ]) {
      expect(PROPERTY.test(ok)).toBe(true);
    }
    for (const bad of [
      "http://shop.example/",
      "https://shop.example",
      "https://shop.example/bn/",
      "sc-domain:localhost",
      "https://a b/",
      "javascript:alert(1)",
    ]) {
      expect(PROPERTY.test(bad)).toBe(false);
    }
  });

  it("waits 5 minutes after a run before Run now may start again", () => {
    const now = Date.parse("2026-12-18T03:00:00.000Z");
    expect(cooldownLeft(null, now)).toBe(0);
    expect(cooldownLeft("garbage", now)).toBe(0);
    expect(cooldownLeft(new Date(now - 60_000).toISOString(), now)).toBe(RUN_COOLDOWN_MS - 60_000);
    expect(cooldownLeft(new Date(now - RUN_COOLDOWN_MS).toISOString(), now)).toBe(0);
  });

  it("gives showrooms ids from their names, not their order", () => {
    expect(showroomIds(["Gulshan Showroom", "Mirpur", "Mirpur", "শোরুম"])).toEqual([
      "gulshan-showroom",
      "mirpur",
      "mirpur-2",
      "showroom",
    ]);
    expect(showroomIds(["Mirpur", "Gulshan Showroom"])[1]).toBe("gulshan-showroom");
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
            { id: "gulshan", location: "locations/abc" },
            { id: "gulshan", location: "locations/dup" },
            { id: "9", location: "locations/nope" },
            { id: "mirpur", location: "not-a-location" },
            { id: "mirpur", location: "locations/ok_1" },
          ],
        },
        ["gulshan", "mirpur"],
      ),
    ).toEqual({
      locations: [
        { id: "gulshan", location: "locations/abc" },
        { id: "mirpur", location: "locations/ok_1" },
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

  it("refuses a redirect origin that carries a username or password", () => {
    expect(httpOrigin("http://user:pass@127.0.0.1:9000/admin")).toBeNull();
    expect(httpOrigin("ftp://127.0.0.1")).toBeNull();
    expect(httpOrigin("http://127.0.0.1:9000/app")).toBe("http://127.0.0.1:9000");
    expect(defaultProperty("https://shop.example")).toBe("https://shop.example/");
    expect(defaultProperty(null)).toBeNull();
  });

  it("signs in with the service account, sends only reads, and keeps the previous numbers when Google refuses", async () => {
    const calls: { url: string; method: string; auth: string; body: string }[] = [];
    const fetchFn = jest.fn(async (url: string | URL, init?: RequestInit) => {
      const href = String(url);
      const headers = init?.headers as Record<string, string> | undefined;
      const body = String(init?.body ?? "");
      calls.push({
        url: href,
        method: init?.method ?? "GET",
        auth: headers?.authorization ?? "",
        body,
      });
      expect(href).not.toContain(PEM_BODY);
      expect(body).not.toContain(PEM_BODY);
      expect(init?.signal).toBeInstanceOf(AbortSignal);
      expect(new URL(href).host).toMatch(/googleapis\.com$/);
      if (href === "https://oauth2.googleapis.com/token") {
        const form = new URLSearchParams(body);
        expect(form.get("grant_type")).toBe("urn:ietf:params:oauth:grant-type:jwt-bearer");
        expect(form.get("assertion")?.split(".")).toHaveLength(3);
        return { ok: true, status: 200, json: async () => ({ access_token: ACCESS }) };
      }
      if (href.includes("/searchAnalytics/query") && !body.includes("dimensions")) {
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
        return { ok: false, status: 500, json: async () => ({}) };
      }
      throw new Error(`unexpected ${href}`);
    });

    const now = new Date("2026-12-18T03:00:00.000Z");
    const ok = await collectMetrics({
      fetchFn: fetchFn as unknown as typeof fetch,
      now,
      gsc: { ...account, property: "https://shop.example/" },
      bingConnected: true,
      keywords: ["cctv"],
      showrooms: [{ id: "gulshan", name: "Gulshan" }],
      locations: [{ id: "gulshan", location: "locations/abc" }],
      previous: previous(),
    });
    expect(ok.clicks_28d).toBe(4);
    expect(ok.indexed).toBe(7);
    expect(ok.keywords).toEqual([{ keyword: "cctv", impressions: 10, position: 2.5 }]);
    expect(ok.showrooms).toEqual([
      { id: "gulshan", name: "Gulshan", location: "locations/abc", status: "awaiting_access" },
    ]);
    expect(ok.last_outcome).toBe("success");
    expect(calls.some((call) => /bing\.com|mybusiness/.test(call.url))).toBe(false);
    expect(calls.some((call) => call.url.includes("attacker"))).toBe(false);
    for (const call of calls) {
      if (call.url === "https://oauth2.googleapis.com/token") continue;
      expect(call.auth).toBe(`Bearer ${ACCESS}`);
    }
    expect(JSON.stringify(ok)).not.toContain(PEM_BODY);
    expect(JSON.stringify(ok)).not.toContain(ACCESS);

    const refused = jest.fn(async () => ({
      ok: false,
      status: 401,
      json: async () => ({ access_token: ACCESS }),
    }));
    const kept = await collectMetrics({
      fetchFn: refused as unknown as typeof fetch,
      now,
      gsc: { ...account, property: "https://shop.example/" },
      bingConnected: false,
      keywords: ["new keyword"],
      showrooms: [],
      locations: [],
      previous: previous(),
    });
    expect(kept.clicks_28d).toBe(42);
    expect(kept.keywords).toEqual([{ keyword: "old", impressions: 5, position: 3 }]);
    expect(kept.last_outcome).toBe("failed");
    expect(JSON.stringify(kept)).not.toContain(ACCESS);
  });

  it("stops the whole run when its time budget runs out", async () => {
    const budget = new AbortController();
    const fetchFn = jest.fn(async (_url: string | URL, init?: RequestInit) => {
      budget.abort();
      expect(init?.signal?.aborted).toBe(true);
      throw new Error("aborted");
    });
    const next = await collectMetrics({
      fetchFn: fetchFn as unknown as typeof fetch,
      now: new Date("2026-12-18T03:00:00.000Z"),
      gsc: { ...account, property: "https://shop.example/" },
      bingConnected: false,
      keywords: [],
      showrooms: [],
      locations: [],
      previous: previous(),
      budget: budget.signal,
    });
    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(next.last_outcome).toBe("failed");
    expect(next.clicks_28d).toBe(42);
  });

  it("does not call Google or Bing, and clears Search Console numbers, when no key is saved", async () => {
    const fetchFn = jest.fn(async () => {
      throw new Error("a search engine was called");
    });
    const next = await collectMetrics({
      fetchFn: fetchFn as unknown as typeof fetch,
      now: new Date("2026-12-18T03:00:00.000Z"),
      gsc: null,
      bingConnected: true,
      keywords: ["cctv"],
      showrooms: [{ id: "gulshan", name: "Gulshan" }],
      locations: [],
      previous: previous(),
    });
    expect(fetchFn).not.toHaveBeenCalled();
    expect(next.bing_connected).toBe(true);
    expect(next.clicks_28d).toBeNull();
    expect(next.keywords).toEqual([{ keyword: "cctv", impressions: 0, position: null }]);
    expect(next.showrooms[0]?.status).toBe("awaiting_access");
    expect(next.last_outcome).toBe("success");
  });

  it("publishes the refresh and the settings, only views the snapshot, and has no sign-in routes", () => {
    expect(findRule("GET", "/admin/seo/metrics")?.need).toEqual({ all: ["content.view"] });
    expect(findRule("POST", "/admin/seo/metrics/run")?.need).toEqual({ all: ["content.publish"] });
    expect(findRule("POST", "/admin/seo/metrics/settings")?.need).toEqual({
      all: ["content.publish"],
    });
    expect(findRule("GET", "/admin/seo/oauth/search-console/start")).toBeUndefined();
    expect(findRule("GET", "/admin/seo/oauth/business-profile/callback")).toBeUndefined();
    expect(findRule("POST", "/admin/seo/metrics")).toBeUndefined();
    expect(SELF_AUDITED.some((path) => matches(path, "/admin/seo/metrics/run"))).toBe(true);
    expect(SELF_AUDITED.some((path) => matches(path, "/admin/seo/metrics/settings"))).toBe(true);
    expect(jobConfig).toEqual({ name: "seo-metrics", schedule: "0 22 * * *" });
  });
});
