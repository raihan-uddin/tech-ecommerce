import { createSign } from "node:crypto";
import type { MedusaContainer } from "@medusajs/framework/types";
import { recordAudit, type AuditActor } from "./audit/record";
import { loadClient } from "./client";
import { dhakaDay } from "./indexnow";
import { PROPERTY, parseServiceAccount, type ServiceAccount } from "./google-service-account";
import { SHOP_SETTINGS_MODULE } from "../modules/shop-settings";
import type ShopSettingsModuleService from "../modules/shop-settings/service";
import { INTEGRATIONS_MODULE } from "../modules/integrations";
import { allValues, type ConnectorRow } from "../modules/integrations/service";
import type IntegrationsModuleService from "../modules/integrations/service";

/**
 * Search Console metrics, the Bing connection flag, and the showroom map (issue 587).
 * Search Console signs in with a read-only service account (`webmasters.readonly`, JWT bearer);
 * its JSON key stays in the encrypted connector. Business Profile is not called: it waits for
 * Google API access, so no scope is requested. This snapshot is counts and queries only.
 * Tests pass a fake fetch. Nothing here calls Merchant Center or Bing.
 */

export const METRICS_KEY = "seo_metrics";
export const KEYWORDS_KEY = "seo_keywords";
export const GBP_KEY = "seo_gbp_map";
export const KEYWORD_MAX = 50;
export const WINDOW_DAYS = 28;
export const TOP_QUERIES = 10;
export const QUERY_ROWS = 250;
/** Run now waits this long after any run. The daily job is not limited. */
export const RUN_COOLDOWN_MS = 5 * 60 * 1000;
/** One time budget for a whole run, on top of each request's own 10 s limit. */
export const RUN_BUDGET_MS = 60 * 1000;

export const BING_CITATIONS_URL = "https://www.bing.com/webmasters/aiperformance";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const GSC = "https://www.googleapis.com/webmasters/v3/sites";
export { PROPERTY, parseServiceAccount, type ServiceAccount };
export const GSC_SCOPE = "https://www.googleapis.com/auth/webmasters.readonly";
export type Outcome = "success" | "incomplete" | "failed" | "never";
export type ShowroomStatus = "awaiting_access";

export type QueryRow = { query: string; clicks: number; impressions: number; position: number };
export type KeywordRow = { keyword: string; impressions: number; position: number | null };

export type SeoMetrics = {
  generated_at: string | null;
  complete: boolean;
  last_outcome: Outcome;
  last_run_at: string | null;
  clicks_28d: number | null;
  impressions_28d: number | null;
  avg_position: number | null;
  indexed: number | null;
  top_queries: QueryRow[];
  keywords: KeywordRow[];
  bing_connected: boolean;
  showrooms: { id: string; name: string; location: string | null; status: ShowroomStatus }[];
};

export type KeywordList = { keywords: string[] };
export type GbpMap = { locations: { id: string; location: string }[] };

const emptyMetrics = (): SeoMetrics => ({
  generated_at: null,
  complete: false,
  last_outcome: "never",
  last_run_at: null,
  clicks_28d: null,
  impressions_28d: null,
  avg_position: null,
  indexed: null,
  top_queries: [],
  keywords: [],
  bing_connected: false,
  showrooms: [],
});

const num = (n: unknown) => (typeof n === "number" && Number.isFinite(n) && n >= 0 ? n : null);
const text = (s: unknown, max: number) =>
  typeof s === "string" && s.trim() ? s.trim().slice(0, max) : null;

export function httpOrigin(raw: string | undefined): string | null {
  if (!raw) return null;
  try {
    const url = new URL(raw);
    if (url.username || url.password) return null;
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    return url.origin;
  } catch {
    return null;
  }
}

/**
 * A signed JWT asking Google for a read-only Search Console token. The audience is always
 * Google's token host: the key's own `token_uri` is ignored, so a pasted key cannot redirect it.
 */
export function serviceAccountAssertion(account: ServiceAccount, now: Date): string {
  const iat = Math.floor(now.getTime() / 1000);
  const part = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const unsigned = `${part({ alg: "RS256", typ: "JWT" })}.${part({
    iss: account.clientEmail,
    scope: GSC_SCOPE,
    aud: TOKEN_URL,
    iat,
    exp: iat + 3600,
  })}`;
  const signature = createSign("RSA-SHA256").update(unsigned).sign(account.privateKey, "base64url");
  return `${unsigned}.${signature}`;
}

/** Milliseconds until Run now may start again, or 0. */
export function cooldownLeft(lastRunAt: string | null, now = Date.now()): number {
  const last = lastRunAt ? Date.parse(lastRunAt) : NaN;
  if (!Number.isFinite(last)) return 0;
  return Math.max(0, last + RUN_COOLDOWN_MS - now);
}

/** A stable showroom id from its name ("Gulshan Showroom" → "gulshan-showroom"). */
export function showroomIds(names: readonly string[]): string[] {
  const used = new Map<string, number>();
  return names.map((name) => {
    const base =
      name
        .normalize("NFKD")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, 16) || "showroom";
    const n = (used.get(base) ?? 0) + 1;
    used.set(base, n);
    return n === 1 ? base : `${base}-${n}`.slice(0, 20);
  });
}

function addDays(iso: string, days: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y!, (m ?? 1) - 1, (d ?? 1) + days)).toISOString().slice(0, 10);
}

/** The last 28 Dhaka dates ending yesterday. */
export function metricsWindow(now = new Date()): { startDate: string; endDate: string } {
  const endDate = addDays(dhakaDay(now), -1);
  return { startDate: addDays(endDate, -(WINDOW_DAYS - 1)), endDate };
}

export function defaultProperty(origin: string | null): string | null {
  if (!origin) return null;
  return origin.endsWith("/") ? origin : `${origin}/`;
}

export function normalizeKeywords(raw: unknown): string[] {
  const list = Array.isArray(raw) ? raw : [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of list) {
    const keyword = text(item, 80);
    if (!keyword) continue;
    const key = keyword.toLocaleLowerCase("en");
    if (seen.has(key) || out.length >= KEYWORD_MAX) continue;
    seen.add(key);
    out.push(keyword);
  }
  return out;
}

const LOCATION = /^locations\/[A-Za-z0-9_-]{1,64}$/;

export function normalizeGbpMap(raw: unknown, showroomIds: readonly string[]): GbpMap {
  const rows =
    raw && typeof raw === "object" && Array.isArray((raw as GbpMap).locations)
      ? (raw as GbpMap).locations
      : [];
  const allowed = new Set(showroomIds);
  const locations: GbpMap["locations"] = [];
  for (const row of rows) {
    if (!row || typeof row !== "object") continue;
    const id = text((row as { id?: unknown }).id, 20);
    const location = text((row as { location?: unknown }).location, 80);
    if (!id || !allowed.has(id) || !location || !LOCATION.test(location)) continue;
    if (locations.some((item) => item.id === id)) continue;
    locations.push({ id, location });
  }
  return { locations };
}

function queryRow(value: unknown): QueryRow | null {
  if (!value || typeof value !== "object") return null;
  const row = value as {
    keys?: unknown;
    clicks?: unknown;
    impressions?: unknown;
    position?: unknown;
  };
  const query = Array.isArray(row.keys) ? text(row.keys[0], 200) : null;
  const clicks = num(row.clicks);
  const impressions = num(row.impressions);
  const position = num(row.position);
  if (!query || clicks === null || impressions === null || position === null) return null;
  return { query, clicks, impressions, position };
}

/** Site totals from a Search Console query with no dimension. That row has no query key. */
export function parseSearchAnalytics(body: unknown): {
  clicks: number;
  impressions: number;
  position: number | null;
} {
  const rows =
    body && typeof body === "object" && Array.isArray((body as { rows?: unknown }).rows)
      ? (body as { rows: unknown[] }).rows
      : [];
  const row = rows[0];
  if (!row || typeof row !== "object") return { clicks: 0, impressions: 0, position: null };
  const clicks = num((row as { clicks?: unknown }).clicks) ?? 0;
  const impressions = num((row as { impressions?: unknown }).impressions) ?? 0;
  const position = num((row as { position?: unknown }).position);
  return { clicks, impressions, position: impressions > 0 && position !== null ? position : null };
}

export function parseQueryRows(body: unknown): QueryRow[] {
  const rows =
    body && typeof body === "object" && Array.isArray((body as { rows?: unknown }).rows)
      ? (body as { rows: unknown[] }).rows
      : [];
  return rows.flatMap((row) => {
    const parsed = queryRow(row);
    return parsed ? [parsed] : [];
  });
}

export function keywordPositions(
  keywords: readonly string[],
  rows: readonly QueryRow[],
): KeywordRow[] {
  return keywords.map((keyword) => {
    const row = rows.find(
      (item) => item.query.toLocaleLowerCase("en") === keyword.toLocaleLowerCase("en"),
    );
    if (!row || row.impressions <= 0) return { keyword, impressions: 0, position: null };
    return { keyword, impressions: row.impressions, position: row.position };
  });
}

export function topQueries(rows: readonly QueryRow[]): QueryRow[] {
  return [...rows]
    .sort((a, b) => b.clicks - a.clicks || b.impressions - a.impressions)
    .slice(0, TOP_QUERIES);
}

/** Sum of indexed URL counts. Null when the body has no sitemap list. */
export function parseIndexed(body: unknown): number | null {
  if (
    !body ||
    typeof body !== "object" ||
    !Array.isArray((body as { sitemap?: unknown }).sitemap)
  ) {
    return null;
  }
  let total = 0;
  let any = false;
  for (const sitemap of (body as { sitemap: unknown[] }).sitemap) {
    const contents =
      sitemap &&
      typeof sitemap === "object" &&
      Array.isArray((sitemap as { contents?: unknown }).contents)
        ? (sitemap as { contents: unknown[] }).contents
        : [];
    for (const content of contents) {
      const indexed =
        content && typeof content === "object" ? (content as { indexed?: unknown }).indexed : null;
      const n = typeof indexed === "string" ? Number(indexed) : indexed;
      if (typeof n === "number" && Number.isFinite(n) && n >= 0) {
        total += Math.floor(n);
        any = true;
      }
    }
  }
  return any ? total : null;
}

export function parseAccessToken(body: unknown): string | null {
  if (!body || typeof body !== "object") return null;
  const token = (body as { access_token?: unknown }).access_token;
  return typeof token === "string" && token.length >= 8 ? token : null;
}

export function normalizeMetrics(value: unknown): SeoMetrics {
  const empty = emptyMetrics();
  if (!value || typeof value !== "object") return empty;
  const row = value as Partial<SeoMetrics>;
  const outcome = row.last_outcome;
  if (
    outcome !== "success" &&
    outcome !== "incomplete" &&
    outcome !== "failed" &&
    outcome !== "never"
  ) {
    return empty;
  }
  const queries = Array.isArray(row.top_queries)
    ? row.top_queries.flatMap((item) => {
        const parsed = queryRow({
          keys: item && typeof item === "object" ? [(item as QueryRow).query] : [],
          clicks: item && typeof item === "object" ? (item as QueryRow).clicks : null,
          impressions: item && typeof item === "object" ? (item as QueryRow).impressions : null,
          position: item && typeof item === "object" ? (item as QueryRow).position : null,
        });
        return parsed ? [parsed] : [];
      })
    : [];
  const keywords = Array.isArray(row.keywords)
    ? row.keywords.flatMap((item) => {
        if (!item || typeof item !== "object") return [];
        const keyword = text((item as KeywordRow).keyword, 80);
        const impressions = num((item as KeywordRow).impressions);
        const position = (item as KeywordRow).position;
        if (!keyword || impressions === null) return [];
        return [
          {
            keyword,
            impressions,
            position: typeof position === "number" && Number.isFinite(position) ? position : null,
          },
        ];
      })
    : [];
  const showrooms = Array.isArray(row.showrooms)
    ? row.showrooms.flatMap((item) => {
        if (!item || typeof item !== "object") return [];
        const id = text((item as { id?: unknown }).id, 20);
        const name = text((item as { name?: unknown }).name, 80);
        const rawStatus = (item as { status?: unknown }).status;
        const status: ShowroomStatus | null = rawStatus === "awaiting_access" ? rawStatus : null;
        if (!id || !name || !status) return [];
        const location = text((item as { location?: unknown }).location, 80);
        return [
          { id, name, location: location && LOCATION.test(location) ? location : null, status },
        ];
      })
    : [];
  return {
    generated_at: typeof row.generated_at === "string" ? row.generated_at : null,
    complete: row.complete === true,
    last_outcome: outcome,
    last_run_at: typeof row.last_run_at === "string" ? row.last_run_at : null,
    clicks_28d: num(row.clicks_28d),
    impressions_28d: num(row.impressions_28d),
    avg_position: num(row.avg_position),
    indexed: num(row.indexed) === null ? null : Math.floor(num(row.indexed)!),
    top_queries: queries.slice(0, TOP_QUERIES),
    keywords: keywords.slice(0, KEYWORD_MAX),
    bing_connected: row.bing_connected === true,
    showrooms,
  };
}

type GoogleAccount = ServiceAccount & { property: string };

const limit = (budget: AbortSignal) => AbortSignal.any([budget, AbortSignal.timeout(10_000)]);

async function accessToken(
  account: ServiceAccount,
  now: Date,
  fetchFn: typeof fetch,
  budget: AbortSignal,
): Promise<string> {
  const res = await fetchFn(TOKEN_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: serviceAccountAssertion(account, now),
    }),
    redirect: "error",
    signal: limit(budget),
  });
  if (!res.ok) throw new Error("Google did not accept the service account.");
  const token = parseAccessToken(await res.json());
  if (!token) throw new Error("Google did not accept the service account.");
  return token;
}

async function googleGet(
  url: string,
  token: string,
  fetchFn: typeof fetch,
  budget: AbortSignal,
): Promise<unknown> {
  const res = await fetchFn(url, {
    headers: { authorization: `Bearer ${token}` },
    redirect: "error",
    signal: limit(budget),
  });
  if (!res.ok) throw new Error(`Google answered ${res.status}`);
  return res.json();
}

/** Search Analytics queries are reads even though Google takes them as POST. */
async function googleQuery(
  url: string,
  token: string,
  json: unknown,
  fetchFn: typeof fetch,
  budget: AbortSignal,
): Promise<unknown> {
  const res = await fetchFn(url, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify(json),
    redirect: "error",
    signal: limit(budget),
  });
  if (!res.ok) throw new Error(`Google answered ${res.status}`);
  return res.json();
}

export async function collectMetrics(input: {
  fetchFn: typeof fetch;
  now: Date;
  gsc: GoogleAccount | null;
  bingConnected: boolean;
  keywords: string[];
  showrooms: { id: string; name: string }[];
  locations: { id: string; location: string }[];
  previous: SeoMetrics;
  budget?: AbortSignal;
}): Promise<SeoMetrics> {
  const budget = input.budget ?? AbortSignal.timeout(RUN_BUDGET_MS);
  const at = input.now.toISOString();
  const next: SeoMetrics = {
    ...input.previous,
    last_run_at: at,
    bing_connected: input.bingConnected,
    // Business Profile waits for Google API access: no scope, no call. The map is kept.
    showrooms: input.showrooms.map((showroom) => ({
      id: showroom.id,
      name: showroom.name,
      location: input.locations.find((item) => item.id === showroom.id)?.location ?? null,
      status: "awaiting_access" as const,
    })),
  };
  let failed = false;

  if (!input.gsc) {
    next.clicks_28d = null;
    next.impressions_28d = null;
    next.avg_position = null;
    next.indexed = null;
    next.top_queries = [];
    next.keywords = input.keywords.map((keyword) => ({ keyword, impressions: 0, position: null }));
  } else {
    try {
      const token = await accessToken(input.gsc, input.now, input.fetchFn, budget);
      const site = encodeURIComponent(input.gsc.property);
      const window = metricsWindow(input.now);
      const query = `${GSC}/${site}/searchAnalytics/query`;
      const totals = parseSearchAnalytics(
        await googleQuery(query, token, { ...window, dataState: "final" }, input.fetchFn, budget),
      );
      const rows = parseQueryRows(
        await googleQuery(
          query,
          token,
          { ...window, dimensions: ["query"], rowLimit: QUERY_ROWS, dataState: "final" },
          input.fetchFn,
          budget,
        ),
      );
      let indexed: number | null = input.previous.indexed;
      try {
        indexed = parseIndexed(
          await googleGet(`${GSC}/${site}/sitemaps`, token, input.fetchFn, budget),
        );
      } catch {
        indexed = input.previous.indexed;
      }
      next.clicks_28d = totals.clicks;
      next.impressions_28d = totals.impressions;
      next.avg_position = totals.position;
      next.indexed = indexed;
      next.top_queries = topQueries(rows);
      next.keywords = keywordPositions(input.keywords, rows);
    } catch {
      failed = true;
    }
  }

  next.complete = !failed;
  next.last_outcome = failed ? "failed" : "success";
  next.generated_at = failed ? input.previous.generated_at : at;
  return next;
}

// One run at a time. A process-local flag is enough: the backend runs as one instance.
let running = false;

async function readSetting<T>(settings: ShopSettingsModuleService, key: string): Promise<T | null> {
  const [row] = await settings.listShopSettings({ key }, { take: 1 });
  return (row?.value as T | undefined) ?? null;
}

async function writeSetting(
  settings: ShopSettingsModuleService,
  key: string,
  value: Record<string, unknown>,
) {
  const [row] = await settings.listShopSettings({ key }, { take: 1 });
  if (row) await settings.updateShopSettings({ id: row.id, value });
  else await settings.createShopSettings({ key, value });
}

export async function showroomList(): Promise<{ id: string; name: string }[]> {
  try {
    const client = await loadClient();
    const names = client.seed.showrooms.map((showroom) => showroom.name);
    const ids = showroomIds(names);
    return names.map((name, index) => ({ id: ids[index]!, name }));
  } catch {
    return [];
  }
}

function gscAccount(values: Record<string, string>, fallback: string | null): GoogleAccount | null {
  const account = parseServiceAccount(values.service_account_json);
  const property = values.property || fallback;
  if (!account || !property || !PROPERTY.test(property)) return null;
  return { ...account, property };
}

export async function loadSeoState(container: MedusaContainer) {
  const settings = container.resolve<ShopSettingsModuleService>(SHOP_SETTINGS_MODULE);
  const integrations = container.resolve<IntegrationsModuleService>(INTEGRATIONS_MODULE);
  const showrooms = await showroomList();
  const [metrics, keywords, map, search, bing] = await Promise.all([
    readSetting(settings, METRICS_KEY),
    readSetting<KeywordList>(settings, KEYWORDS_KEY),
    readSetting(settings, GBP_KEY),
    integrations.view("search_console"),
    integrations.view("bing_webmaster"),
  ]);
  return {
    metrics: normalizeMetrics(metrics),
    keywords: normalizeKeywords(keywords?.keywords),
    map: normalizeGbpMap(
      map,
      showrooms.map((showroom) => showroom.id),
    ),
    showrooms,
    accounts: {
      search_console: {
        connected: !!search?.fields.some(
          (field) => field.key === "service_account_json" && field.value,
        ),
      },
      bing_webmaster: {
        connected: !!bing?.fields.some((field) => field.key === "api_key" && field.value),
      },
      business_profile: "awaiting_access" as const,
      merchant_center: "manual" as const,
    },
  };
}

/** Daily refresh and the staff button. A second caller gets "busy" and is not audited. */
export async function runSeoMetrics(
  container: MedusaContainer,
  fetchFn: typeof fetch,
  actor: AuditActor,
): Promise<"busy" | "success" | "incomplete" | "failed"> {
  if (running) return "busy";
  running = true;
  try {
    const settings = container.resolve<ShopSettingsModuleService>(SHOP_SETTINGS_MODULE);
    const integrations = container.resolve<IntegrationsModuleService>(INTEGRATIONS_MODULE);
    const state = await loadSeoState(container);
    const property = defaultProperty(httpOrigin(process.env.STOREFRONT_URL));
    const searchValues = allValues(
      (await integrations.getRow("search_console")) as ConnectorRow | null,
    );
    const bing = allValues((await integrations.getRow("bing_webmaster")) as ConnectorRow | null);
    const gsc = gscAccount(searchValues, property);
    const snapshot = await collectMetrics({
      fetchFn,
      now: new Date(),
      gsc,
      bingConnected: !!bing.api_key,
      keywords: state.keywords,
      showrooms: state.showrooms,
      locations: state.map.locations,
      previous: state.metrics,
    });
    await writeSetting(settings, METRICS_KEY, snapshot);
    await recordAudit(container, {
      actor,
      action: "seo.metrics.refresh",
      entity_type: "seo_metrics",
      after: {
        outcome: snapshot.last_outcome,
        clicks_28d: snapshot.clicks_28d,
        keywords: snapshot.keywords.length,
        showrooms: snapshot.showrooms.length,
      },
      source: actor.user_id ? "medusa" : "system",
    });
    return snapshot.last_outcome === "never" ? "success" : snapshot.last_outcome;
  } finally {
    running = false;
  }
}

export function resetSeoMetricsLock() {
  running = false;
}
