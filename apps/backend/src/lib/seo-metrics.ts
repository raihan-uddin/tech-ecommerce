import { createHmac, timingSafeEqual } from "node:crypto";
import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { recordAudit, type AuditActor } from "./audit/record";
import { loadClient } from "./client";
import { dhakaDay } from "./indexnow";
import { SHOP_SETTINGS_MODULE } from "../modules/shop-settings";
import type ShopSettingsModuleService from "../modules/shop-settings/service";
import { INTEGRATIONS_MODULE } from "../modules/integrations";
import { connectorDef } from "../modules/integrations/catalog";
import { allValues, prepareValues, type ConnectorRow } from "../modules/integrations/service";
import type IntegrationsModuleService from "../modules/integrations/service";
import { updateConnectorWorkflow } from "../workflows/integrations/update-connector";

/**
 * Search Console, Bing, and Business Profile metrics (issue 587).
 * Credentials stay in the integration connectors (encrypted). This snapshot is counts and
 * queries only. Tests pass a fake fetch. Nothing here calls Merchant Center.
 */

export const METRICS_KEY = "seo_metrics";
export const KEYWORDS_KEY = "seo_keywords";
export const GBP_KEY = "seo_gbp_map";
export const KEYWORD_MAX = 50;
export const WINDOW_DAYS = 28;
export const TOP_QUERIES = 10;
export const QUERY_ROWS = 250;
const STATE_MS = 10 * 60 * 1000;
const SHOWROOM_CAP = 20;

export const BING_CITATIONS_URL = "https://www.bing.com/webmasters/aiperformance";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const GSC = "https://www.googleapis.com/webmasters/v3/sites";
const GBP_VERIFICATIONS = "https://mybusinessverifications.googleapis.com/v1";

export const OAUTH_PROVIDERS = {
  "search-console": {
    slug: "search_console" as const,
    scope: "https://www.googleapis.com/auth/webmasters.readonly",
  },
  "business-profile": {
    slug: "business_profile" as const,
    scope: "https://www.googleapis.com/auth/business.manage",
  },
};

export type OauthProvider = keyof typeof OAUTH_PROVIDERS;
export type Outcome = "success" | "incomplete" | "failed" | "never";
export type ShowroomStatus = "not_connected" | "pending" | "verified";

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

/** HMAC key for the OAuth state. Production requires SETTINGS_ENCRYPTION_KEY. */
export function oauthHmacKey(env: NodeJS.ProcessEnv): string | null {
  if (env.SETTINGS_ENCRYPTION_KEY) return env.SETTINGS_ENCRYPTION_KEY;
  if (env.NODE_ENV === "test" || env.NODE_ENV === "development") return "technova-local-dev-only";
  return null;
}

export function signOauthState(provider: string, exp: number, key: string): string {
  const payload = Buffer.from(`${provider}.${exp}`).toString("base64url");
  const sig = createHmac("sha256", key).update(payload).digest("base64url");
  return `${payload}.${sig}`;
}

/** The provider slug when the state is intact and unexpired, else null. */
export function readOauthState(state: string, key: string, now = Date.now()): string | null {
  const dot = state.lastIndexOf(".");
  if (dot <= 0) return null;
  const payload = state.slice(0, dot);
  const sig = state.slice(dot + 1);
  const expected = createHmac("sha256", key).update(payload).digest("base64url");
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  let decoded: string;
  try {
    decoded = Buffer.from(payload, "base64url").toString("utf8");
  } catch {
    return null;
  }
  const match = /^([a-z_]+)\.(\d+)$/.exec(decoded);
  if (!match) return null;
  const exp = Number(match[2]);
  if (!Number.isFinite(exp) || exp < now) return null;
  return match[1]!;
}

export function authorizeUrl(input: {
  clientId: string;
  redirectUri: string;
  scope: string;
  state: string;
}): string {
  const url = new URL(AUTH_URL);
  url.searchParams.set("client_id", input.clientId);
  url.searchParams.set("redirect_uri", input.redirectUri);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", input.scope);
  url.searchParams.set("access_type", "offline");
  url.searchParams.set("prompt", "consent");
  url.searchParams.set("state", input.state);
  return url.href;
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

export function parseVerification(body: unknown): "verified" | "pending" {
  const rows =
    body &&
    typeof body === "object" &&
    Array.isArray((body as { verifications?: unknown }).verifications)
      ? (body as { verifications: unknown[] }).verifications
      : [];
  const done = rows.some(
    (row) =>
      row &&
      typeof row === "object" &&
      ((row as { state?: unknown }).state === "COMPLETED" ||
        (row as { state?: unknown }).state === "VERIFIED"),
  );
  return done ? "verified" : "pending";
}

export function parseRefreshToken(body: unknown): string | null {
  if (!body || typeof body !== "object") return null;
  const token = (body as { refresh_token?: unknown }).refresh_token;
  return typeof token === "string" && token.length >= 8 ? token : null;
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
        const status: ShowroomStatus | null =
          rawStatus === "not_connected" || rawStatus === "pending" || rawStatus === "verified"
            ? rawStatus
            : null;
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

type GoogleLogin = { clientId: string; clientSecret: string; refreshToken: string };
type GoogleAccount = GoogleLogin & { property: string };

async function postToken(fetchFn: typeof fetch, body: URLSearchParams): Promise<unknown> {
  const res = await fetchFn(TOKEN_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body,
    redirect: "error",
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error("Google did not accept the saved sign-in.");
  return res.json();
}

async function accessToken(account: GoogleLogin, fetchFn: typeof fetch): Promise<string> {
  const token = parseAccessToken(
    await postToken(
      fetchFn,
      new URLSearchParams({
        grant_type: "refresh_token",
        refresh_token: account.refreshToken,
        client_id: account.clientId,
        client_secret: account.clientSecret,
      }),
    ),
  );
  if (!token) throw new Error("Google did not accept the saved sign-in.");
  return token;
}

async function googleGet(url: string, token: string, fetchFn: typeof fetch): Promise<unknown> {
  const res = await fetchFn(url, {
    headers: { authorization: `Bearer ${token}` },
    redirect: "error",
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`Google answered ${res.status}`);
  return res.json();
}

async function googlePost(
  url: string,
  token: string,
  json: unknown,
  fetchFn: typeof fetch,
): Promise<unknown> {
  const res = await fetchFn(url, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify(json),
    redirect: "error",
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`Google answered ${res.status}`);
  return res.json();
}

export async function exchangeAuthCode(input: {
  code: string;
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  fetchFn: typeof fetch;
}): Promise<string> {
  const token = parseRefreshToken(
    await postToken(
      input.fetchFn,
      new URLSearchParams({
        grant_type: "authorization_code",
        code: input.code,
        client_id: input.clientId,
        client_secret: input.clientSecret,
        redirect_uri: input.redirectUri,
      }),
    ),
  );
  if (!token) throw new Error("Google did not return a refresh token.");
  return token;
}

export async function collectMetrics(input: {
  fetchFn: typeof fetch;
  now: Date;
  gsc: GoogleAccount | null;
  gbpToken: GoogleLogin | null;
  bingConnected: boolean;
  keywords: string[];
  showrooms: { id: string; name: string }[];
  locations: { id: string; location: string }[];
  previous: SeoMetrics;
}): Promise<SeoMetrics> {
  const at = input.now.toISOString();
  const next: SeoMetrics = {
    ...input.previous,
    last_run_at: at,
    bing_connected: input.bingConnected,
    showrooms: input.showrooms.map((showroom) => {
      const mapped = input.locations.find((item) => item.id === showroom.id)?.location ?? null;
      const prev = input.previous.showrooms.find((item) => item.id === showroom.id);
      return {
        id: showroom.id,
        name: showroom.name,
        location: mapped,
        status: !input.gbpToken || !mapped ? "not_connected" : (prev?.status ?? "pending"),
      };
    }),
  };
  let failed = 0;
  let tried = 0;

  if (!input.gsc) {
    next.clicks_28d = null;
    next.impressions_28d = null;
    next.avg_position = null;
    next.indexed = null;
    next.top_queries = [];
    next.keywords = input.keywords.map((keyword) => ({ keyword, impressions: 0, position: null }));
  } else {
    tried += 1;
    try {
      const token = await accessToken(input.gsc, input.fetchFn);
      const site = encodeURIComponent(input.gsc.property);
      const window = metricsWindow(input.now);
      const totals = parseSearchAnalytics(
        await googlePost(
          `${GSC}/${site}/searchAnalytics/query`,
          token,
          { ...window, dataState: "final" },
          input.fetchFn,
        ),
      );
      const rows = parseQueryRows(
        await googlePost(
          `${GSC}/${site}/searchAnalytics/query`,
          token,
          { ...window, dimensions: ["query"], rowLimit: QUERY_ROWS, dataState: "final" },
          input.fetchFn,
        ),
      );
      let indexed: number | null = input.previous.indexed;
      try {
        indexed = parseIndexed(await googleGet(`${GSC}/${site}/sitemaps`, token, input.fetchFn));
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
      failed += 1;
    }
  }

  const mapped = next.showrooms.filter((showroom) => showroom.location && input.gbpToken);
  if (input.gbpToken && mapped.length) {
    tried += 1;
    try {
      const token = await accessToken(input.gbpToken, input.fetchFn);
      const updated = [];
      for (const showroom of next.showrooms.slice(0, SHOWROOM_CAP)) {
        if (!showroom.location) {
          updated.push(showroom);
          continue;
        }
        const body = await googleGet(
          `${GBP_VERIFICATIONS}/${showroom.location}/verifications`,
          token,
          input.fetchFn,
        );
        updated.push({ ...showroom, status: parseVerification(body) });
      }
      next.showrooms = updated;
    } catch {
      failed += 1;
    }
  }

  const ok = failed === 0;
  next.complete = ok;
  next.last_outcome = ok ? "success" : failed === tried ? "failed" : "incomplete";
  next.generated_at = ok ? at : input.previous.generated_at;
  return next;
}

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
    return client.seed.showrooms.map((showroom, index) => ({
      id: String(index),
      name: showroom.name,
    }));
  } catch {
    return [];
  }
}

function googleLogin(values: Record<string, string>): GoogleLogin | null {
  if (!values.client_id || !values.client_secret || !values.refresh_token) return null;
  return {
    clientId: values.client_id,
    clientSecret: values.client_secret,
    refreshToken: values.refresh_token,
  };
}

function gscAccount(values: Record<string, string>, property: string | null): GoogleAccount | null {
  const login = googleLogin(values);
  const site = values.property || property;
  if (!login || !site) return null;
  return { ...login, property: site };
}

export async function loadSeoState(container: MedusaContainer) {
  const settings = container.resolve<ShopSettingsModuleService>(SHOP_SETTINGS_MODULE);
  const integrations = container.resolve<IntegrationsModuleService>(INTEGRATIONS_MODULE);
  const showrooms = await showroomList();
  const [metrics, keywords, map, search, bing, profile] = await Promise.all([
    readSetting(settings, METRICS_KEY),
    readSetting<KeywordList>(settings, KEYWORDS_KEY),
    readSetting(settings, GBP_KEY),
    integrations.view("search_console"),
    integrations.view("bing_webmaster"),
    integrations.view("business_profile"),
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
        client_saved: !!search?.fields.some((field) => field.key === "client_id" && field.value),
        connected: !!search?.fields.some((field) => field.key === "refresh_token" && field.value),
      },
      bing_webmaster: {
        connected: !!bing?.fields.some((field) => field.key === "api_key" && field.value),
      },
      business_profile: {
        client_saved: !!profile?.fields.some((field) => field.key === "client_id" && field.value),
        connected: !!profile?.fields.some((field) => field.key === "refresh_token" && field.value),
      },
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
    const profileValues = allValues(
      (await integrations.getRow("business_profile")) as ConnectorRow | null,
    );
    const bing = allValues((await integrations.getRow("bing_webmaster")) as ConnectorRow | null);
    const gsc = gscAccount(searchValues, property);
    const gbp = googleLogin(profileValues);
    const snapshot = await collectMetrics({
      fetchFn,
      now: new Date(),
      gsc,
      gbpToken: gbp,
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

export function oauthRedirectUri(origin: string, provider: OauthProvider): string {
  return `${origin}/admin/seo/oauth/${provider}/callback`;
}

export async function startOauth(
  container: MedusaContainer,
  provider: OauthProvider,
  env: NodeJS.ProcessEnv,
) {
  const spec = OAUTH_PROVIDERS[provider];
  const key = oauthHmacKey(env);
  const origin = httpOrigin(env.BACKEND_PUBLIC_URL);
  if (!key || !origin)
    return { error: "Search metrics are not set up on this installation." as const };
  const integrations = container.resolve<IntegrationsModuleService>(INTEGRATIONS_MODULE);
  const values = allValues(await integrations.getRow(spec.slug));
  if (!values.client_id || !values.client_secret) {
    return { error: "Save the client id and secret under Settings → Integrations first." as const };
  }
  const state = signOauthState(spec.slug, Date.now() + STATE_MS, key);
  return {
    url: authorizeUrl({
      clientId: values.client_id,
      redirectUri: oauthRedirectUri(origin, provider),
      scope: spec.scope,
      state,
    }),
  };
}

/** Exchange the code, store the refresh token, and return the clean admin path. Never throws. */
export async function finishOauth(
  container: MedusaContainer,
  provider: OauthProvider,
  query: { code?: string; state?: string },
  fetchFn: typeof fetch,
  actor: AuditActor,
  env: NodeJS.ProcessEnv = process.env,
): Promise<string> {
  const clean = "/app/seo";
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER);
  try {
    const spec = OAUTH_PROVIDERS[provider];
    const key = oauthHmacKey(env);
    const origin = httpOrigin(env.BACKEND_PUBLIC_URL);
    if (!key || !origin || !query.code || !query.state) return clean;
    if (readOauthState(query.state, key) !== spec.slug) return clean;
    const integrations = container.resolve<IntegrationsModuleService>(INTEGRATIONS_MODULE);
    const values = allValues(await integrations.getRow(spec.slug));
    if (!values.client_id || !values.client_secret) return clean;
    const refresh = await exchangeAuthCode({
      code: query.code,
      clientId: values.client_id,
      clientSecret: values.client_secret,
      redirectUri: oauthRedirectUri(origin, provider),
      fetchFn,
    });
    const def = connectorDef(spec.slug);
    if (!def) return clean;
    const prepared = prepareValues(spec.slug, def, { refresh_token: refresh });
    if (prepared.errors.length || !prepared.secrets.refresh_token) return clean;
    await updateConnectorWorkflow(container).run({
      input: { slug: spec.slug, settings: {}, secrets: prepared.secrets, actor },
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "failed";
    logger.warn(
      `[seo] oauth callback failed: ${/token|secret|code=/i.test(message) ? "rejected" : message.slice(0, 200)}`,
    );
  }
  return clean;
}

export function resetSeoMetricsLock() {
  running = false;
}
