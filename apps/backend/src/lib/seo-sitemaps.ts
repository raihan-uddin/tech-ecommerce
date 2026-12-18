import type { MedusaContainer } from "@medusajs/framework/types";
import { SHOP_SETTINGS_MODULE } from "../modules/shop-settings";
import type ShopSettingsModuleService from "../modules/shop-settings/service";

/**
 * URL counts for the sitemaps the storefront already publishes (issue 529, A09).
 * Read over the storefront address. Nothing here changes sitemap.xml or lib/sitemap.ts.
 * The snapshot is the shop setting `seo_sitemap_counts` (no migration).
 */

export const SITEMAP_KEY = "seo_sitemap_counts";
/** One count, index plus children, must finish inside this. */
export const SITEMAP_BUDGET_MS = 20_000;
/** The live index lists six files. More than this is not our sitemap. */
export const SITEMAP_MAX_FILES = 12;

const FILE_PATH = /^\/sitemaps\/[a-z0-9-]{1,64}\.xml$/i;

export type SitemapFileCount = { path: string; urls: number; ok: boolean };
export type SitemapOutcome = "success" | "incomplete" | "failed" | "never";

export type SitemapCounts = {
  /** When a complete count was stored. Stays put when a later count does not finish. */
  generated_at: string | null;
  complete: boolean;
  last_outcome: SitemapOutcome;
  last_run_at: string | null;
  /** `<loc>` values whose path is not under /bn. */
  en: number;
  /** `<loc>` values on /bn. */
  bn: number;
  files: SitemapFileCount[];
};

export function emptySitemapCounts(): SitemapCounts {
  return {
    generated_at: null,
    complete: false,
    last_outcome: "never",
    last_run_at: null,
    en: 0,
    bn: 0,
    files: [],
  };
}

/** http(s) origin only. Drops any userinfo and path. */
export function httpOrigin(raw: string | undefined): string | null {
  if (!raw) return null;
  try {
    const url = new URL(raw);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    return url.origin;
  } catch {
    return null;
  }
}

/** Where to read the XML. The internal address wins, same as IndexNow's submit-all. */
export function sitemapReadBase(env: NodeJS.ProcessEnv): string | null {
  return httpOrigin(env.STOREFRONT_INTERNAL_URL) ?? httpOrigin(env.STOREFRONT_URL);
}

/** The public address staff can open. Never the internal one. */
export function publicSiteUrl(env: NodeJS.ProcessEnv): string | null {
  return httpOrigin(env.STOREFRONT_URL);
}

export function sitemapLocs(xml: string): string[] {
  return [...xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)].map((m) => m[1]!.replace(/&amp;/g, "&"));
}

/** A child sitemap we are willing to read: `/sitemaps/<name>.xml` only. */
export function childSitemapPath(loc: string): string | null {
  try {
    const path = new URL(loc, "https://sitemap.invalid").pathname;
    return FILE_PATH.test(path) ? path : null;
  } catch {
    return null;
  }
}

export function isBanglaSitemapPath(pathname: string): boolean {
  return pathname === "/bn" || pathname.startsWith("/bn/");
}

export function splitSitemapLocs(locs: readonly string[]): { en: number; bn: number } {
  let en = 0;
  let bn = 0;
  for (const loc of locs) {
    let path: string;
    try {
      path = new URL(loc, "https://sitemap.invalid").pathname;
    } catch {
      path = loc;
    }
    if (isBanglaSitemapPath(path)) bn += 1;
    else en += 1;
  }
  return { en, bn };
}

export function normalizeSitemapCounts(value: unknown): SitemapCounts {
  const empty = emptySitemapCounts();
  if (!value || typeof value !== "object") return empty;
  const row = value as Partial<SitemapCounts>;
  const outcome = row.last_outcome;
  if (
    outcome !== "success" &&
    outcome !== "incomplete" &&
    outcome !== "failed" &&
    outcome !== "never"
  ) {
    return empty;
  }
  const files = Array.isArray(row.files)
    ? row.files.flatMap((file) => {
        if (!file || typeof file !== "object") return [];
        const item = file as Partial<SitemapFileCount>;
        if (typeof item.path !== "string" || !FILE_PATH.test(item.path)) return [];
        const urls = typeof item.urls === "number" && item.urls >= 0 ? Math.floor(item.urls) : 0;
        return [{ path: item.path, urls, ok: item.ok === true }];
      })
    : [];
  return {
    generated_at: typeof row.generated_at === "string" ? row.generated_at : null,
    complete: row.complete === true,
    last_outcome: outcome,
    last_run_at: typeof row.last_run_at === "string" ? row.last_run_at : null,
    en: typeof row.en === "number" && row.en >= 0 ? Math.floor(row.en) : 0,
    bn: typeof row.bn === "number" && row.bn >= 0 ? Math.floor(row.bn) : 0,
    files,
  };
}

type Collected = { en: number; bn: number; files: SitemapFileCount[]; complete: boolean };

/**
 * Read `/sitemap.xml` and each `/sitemaps/*.xml` it names, on `base` only.
 * A child address on another host is read as that path on `base`, never fetched as given.
 * `complete` is false when the time budget runs out, a file fails, or the index names too many files.
 * The index itself throwing is left to the caller.
 */
export async function collectSitemapCounts(
  base: string,
  fetchFn: typeof fetch,
  started = Date.now(),
  budgetMs = SITEMAP_BUDGET_MS,
): Promise<Collected> {
  const get = async (path: string) => {
    if (Date.now() - started > budgetMs) return null;
    const res = await fetchFn(new URL(path, base).href, {
      redirect: "error",
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw new Error(`sitemap ${path} answered ${res.status}`);
    return res.text();
  };
  const index = await get("/sitemap.xml");
  if (index === null) return { en: 0, bn: 0, files: [], complete: false };
  const paths: string[] = [];
  for (const loc of sitemapLocs(index)) {
    const path = childSitemapPath(loc);
    if (path && !paths.includes(path)) paths.push(path);
  }
  if (paths.length > SITEMAP_MAX_FILES) return { en: 0, bn: 0, files: [], complete: false };

  let en = 0;
  let bn = 0;
  const files: SitemapFileCount[] = [];
  for (const path of paths) {
    if (Date.now() - started > budgetMs) return { en: 0, bn: 0, files: [], complete: false };
    try {
      const xml = await get(path);
      if (xml === null) return { en: 0, bn: 0, files: [], complete: false };
      const locs = sitemapLocs(xml);
      const split = splitSitemapLocs(locs);
      en += split.en;
      bn += split.bn;
      files.push({ path, urls: locs.length, ok: true });
    } catch {
      return { en: 0, bn: 0, files: [], complete: false };
    }
  }
  return { en, bn, files, complete: true };
}

async function settingsOf(scope: MedusaContainer) {
  return scope.resolve<ShopSettingsModuleService>(SHOP_SETTINGS_MODULE);
}

export async function loadSitemapCounts(scope: MedusaContainer): Promise<SitemapCounts> {
  const stored = await (await settingsOf(scope)).getSetting(SITEMAP_KEY);
  return normalizeSitemapCounts(stored);
}

async function saveSitemapCounts(scope: MedusaContainer, snapshot: SitemapCounts) {
  const settings = await settingsOf(scope);
  const [row] = await settings.listShopSettings({ key: SITEMAP_KEY }, { take: 1 });
  if (row) await settings.updateShopSettings({ id: row.id, value: snapshot });
  else await settings.createShopSettings({ key: SITEMAP_KEY, value: snapshot });
}

export type SitemapRefresh =
  | { status: "ok"; snapshot: SitemapCounts }
  | { status: "no_base"; snapshot: SitemapCounts }
  | { status: "unread"; snapshot: SitemapCounts };

/**
 * Count the sitemaps and store the snapshot. A count that does not finish keeps the
 * previous numbers and generated_at, and records the new outcome.
 */
export async function refreshSitemapCounts(
  scope: MedusaContainer,
  env: NodeJS.ProcessEnv,
  fetchFn: typeof fetch = fetch,
  at = new Date(),
): Promise<SitemapRefresh> {
  const previous = await loadSitemapCounts(scope);
  const stamp = at.toISOString();
  const keep = (last_outcome: SitemapOutcome): SitemapCounts => ({
    ...previous,
    complete: false,
    last_outcome,
    last_run_at: stamp,
  });
  const base = sitemapReadBase(env);
  if (!base) {
    const snapshot = keep("failed");
    await saveSitemapCounts(scope, snapshot);
    return { status: "no_base", snapshot };
  }
  try {
    // The budget runs on the real clock; `at` only stamps the result.
    const collected = await collectSitemapCounts(base, fetchFn, Date.now());
    if (!collected.complete) {
      const snapshot = keep("incomplete");
      await saveSitemapCounts(scope, snapshot);
      return { status: "unread", snapshot };
    }
    const snapshot: SitemapCounts = {
      generated_at: stamp,
      complete: true,
      last_outcome: "success",
      last_run_at: stamp,
      en: collected.en,
      bn: collected.bn,
      files: collected.files,
    };
    await saveSitemapCounts(scope, snapshot);
    return { status: "ok", snapshot };
  } catch {
    const snapshot = keep("failed");
    await saveSitemapCounts(scope, snapshot);
    return { status: "unread", snapshot };
  }
}

let counting = false;

/** One count at a time in this process. Null means another count is already running. */
export async function withSitemapLock<T>(run: () => Promise<T>): Promise<T | null> {
  if (counting) return null;
  counting = true;
  try {
    return await run();
  } finally {
    counting = false;
  }
}
