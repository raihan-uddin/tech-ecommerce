// 301 redirects (technical-seo-spec §2; issue 261). Staff manage "old path → new path" pairs in
// the admin; the storefront proxy reads them from GET /store/redirects and answers 301. Pure
// rules here; the storefront keeps its own copy of the lookup (apps/storefront/src/lib/redirects.ts).

import { isShopPage } from "./shop-addresses";

export const MAX_REDIRECT_PATH = 500;
/** Paths the storefront never redirects (its own machinery) or must never lose (the home page). */
const RESERVED = /^\/(?:api|_next|sitemaps|sitemap\.xml|robots\.txt)(?:\/|$)/;

/**
 * A site path as stored: starts with one "/", no host, query, fragment, spaces, control
 * characters or backslashes, no trailing slash. A percent-encoded path (a Bangla slug copied
 * from the address bar) is stored decoded, which is how the storefront compares it.
 * null = not acceptable.
 */
export function normalizeRedirectPath(input: unknown): string | null {
  if (typeof input !== "string") return null;
  let p: string;
  try {
    p = decodeURI(input.trim());
  } catch {
    return null; // a broken %-escape
  }
  if (p.length > 1) p = p.replace(/\/+$/, "");
  if (!p || p.length > MAX_REDIRECT_PATH) return null;
  // Only an internal path: "/x", never "//host", "/\host" or a URL.
  if (!/^\/(?![/\\])[^\s\\?#\p{Cc}]*$/u.test(p)) return null;
  if (p.includes("//")) return null;
  return p;
}

/**
 * Whether `path` is under one of the shop's locale prefixes (/bn, /bn/…, and the default
 * locale's /en too). Rules are written without a locale: the storefront applies one rule under
 * every prefix, and a default-locale prefix would bounce against its own "/en/x → /x" redirect.
 */
export function hasLocalePrefix(path: string, locales: readonly string[]): boolean {
  return locales.includes(path.split("/")[1]!);
}

/** Whether staff may redirect *from* this path: not the home page, not a reserved path. */
export function canRedirectFrom(path: string): boolean {
  return path !== "/" && !RESERVED.test(path);
}

export type RedirectRow = { id: string; from_path: string; to_path: string };
export type RedirectPair = { from_path: string; to_path: string };
export type CategoryHandleRow = {
  id: string;
  handle: string;
  parent_category_id?: string | null;
  /** Store API lists a category only when this is true. Absent means not public. */
  is_active?: boolean | null;
  /** Store API hides a category when this is true. */
  is_internal?: boolean | null;
};

export interface RedirectSyncPlan {
  /** Existing rows to soft-delete (live-path reuse or loop prevention). */
  toDelete: RedirectRow[];
  /** Existing rows whose `to_path` changes (chain collapse or updated target). */
  toUpdate: { before: RedirectRow; to_path: string }[];
  /** New redirect pairs to create. */
  toCreate: RedirectPair[];
}

/**
 * Whether adding `from → to` to `existing` (which has no loop) would make one: a → b → a. A new
 * loop must pass through the new pair, so following the targets from `from` finds it.
 */
export function redirectLoops(
  existing: readonly { from_path: string; to_path: string }[],
  from: string,
  to: string,
): boolean {
  const next = new Map(existing.map((r) => [r.from_path, r.to_path]));
  next.set(from, to);
  let at = from;
  for (let hop = 0; hop <= existing.length + 1; hop++) {
    const target = next.get(at);
    if (target === undefined) return false;
    if (target === from) return true;
    at = target;
  }
  return true;
}

/**
 * Resolves the final target of `start` through `byFrom`, stopping on any cycle so a rule is never
 * chained to another redirect.
 */
export function followRedirectTarget(
  byFrom: ReadonlyMap<string, { to_path: string }>,
  start: string,
  stopAt?: string,
): string {
  let at = start;
  const seen = new Set<string>(stopAt ? [stopAt, start] : [start]);
  for (let hop = 0; hop <= byFrom.size; hop++) {
    const next = byFrom.get(at)?.to_path;
    if (!next || seen.has(next)) break;
    seen.add(next);
    at = next;
  }
  return at;
}

/**
 * Locale-free public path for every category (`/{top}` or `/{parent}/{child}`, walking ancestors).
 * Categories with a broken or cyclic parent chain are omitted.
 */
export function categoryPublicPaths(categories: readonly CategoryHandleRow[]): Map<string, string> {
  const byId = new Map(categories.map((c) => [c.id, c]));
  const out = new Map<string, string>();
  for (const cat of categories) {
    const segs: string[] = [];
    const seen = new Set<string>();
    let cur: CategoryHandleRow | undefined = cat;
    let valid = true;
    while (cur) {
      if (seen.has(cur.id) || !cur.handle) {
        valid = false;
        break;
      }
      seen.add(cur.id);
      segs.unshift(cur.handle);
      cur = cur.parent_category_id ? byId.get(cur.parent_category_id) : undefined;
      if (cur === undefined && segs.length > 0 && byId.get(cat.id)) {
        // Check if parent_category_id was set but missing from the table (orphan).
        const lastId = [...seen].at(-1)!;
        if (byId.get(lastId)?.parent_category_id) {
          valid = false;
          break;
        }
      }
    }
    if (!valid || !segs.length) continue;
    const normalized = normalizeRedirectPath(`/${segs.join("/")}`);
    if (normalized) out.set(cat.id, normalized);
  }
  return out;
}

/**
 * A category the storefront can open: `is_active` and not `is_internal`, and the same for every
 * ancestor. Matches the Store API filter. A broken or cyclic parent chain is not public.
 */
export function categoryIsPublic(
  id: string,
  byId: ReadonlyMap<string, CategoryHandleRow>,
): boolean {
  const seen = new Set<string>();
  let cur = byId.get(id);
  while (cur) {
    if (seen.has(cur.id)) return false;
    seen.add(cur.id);
    if (cur.is_active !== true || cur.is_internal === true) return false;
    if (!cur.parent_category_id) return true;
    const parent = byId.get(cur.parent_category_id);
    if (!parent) return false;
    cur = parent;
  }
  return false;
}

/**
 * Computes path moves and newly-live paths caused by a category handle, parent, or visibility
 * change (issue 852, issue 1042): the category itself, every child whose path contains it,
 * its brand landing pages (`/{categoryPath}/{brand}`, the filter pages kept in admin), and any
 * existing redirect targets under the old category prefix (a second rename of a brand page).
 * A move is recorded even when the category is still a draft. `livePaths` includes a path only
 * when the category is public afterwards, so a draft does not delete the redirect on that path.
 */
export function categoryRedirectMoves(
  beforeCats: readonly CategoryHandleRow[],
  afterCats: readonly CategoryHandleRow[],
  filterPages: readonly { category: string; brand: string }[],
  existingRedirects: readonly { from_path: string; to_path: string }[] = [],
): { moves: RedirectPair[]; livePaths: string[] } {
  const beforeById = new Map(beforeCats.map((c) => [c.id, c]));
  const afterById = new Map(afterCats.map((c) => [c.id, c]));
  const beforePaths = categoryPublicPaths(beforeCats);
  const afterPaths = categoryPublicPaths(afterCats);
  const moves: RedirectPair[] = [];
  const seenMoves = new Set<string>();
  const livePaths = new Set<string>();

  const addLive = (path: string) => {
    const n = normalizeRedirectPath(path);
    if (n) livePaths.add(n);
  };

  const addMove = (from: string, to: string, live: boolean) => {
    const f = normalizeRedirectPath(from);
    const t = normalizeRedirectPath(to);
    if (!f || !t || f === t) return;
    // A category at the address of the shop's own pages, or above one (/brand/…): they stay.
    if (isShopPage(f.split("/")[1]!)) return;
    const key = `${f}->${t}`;
    if (seenMoves.has(key)) return;
    seenMoves.add(key);
    moves.push({ from_path: f, to_path: t });
    if (live) livePaths.add(t);
  };

  const brandPaths = (handle: string | undefined, otherHandle: string | undefined) =>
    filterPages.filter((fp) => fp.category === handle || fp.category === otherHandle);

  const changedCategoryOldPaths = new Set<string>();
  for (const after of afterCats) {
    const oldPath = beforePaths.get(after.id);
    const newPath = afterPaths.get(after.id);
    if (!oldPath || !newPath) continue;
    const live = categoryIsPublic(after.id, afterById);
    const wasLive = categoryIsPublic(after.id, beforeById);
    const oldHandle = beforeById.get(after.id)?.handle;
    const brands = brandPaths(oldHandle, after.handle);
    if (oldPath !== newPath) {
      changedCategoryOldPaths.add(oldPath);
      addMove(oldPath, newPath, live);
      for (const fp of brands) addMove(`${oldPath}/${fp.brand}`, `${newPath}/${fp.brand}`, live);
    } else if (live && !wasLive) {
      addLive(newPath);
      for (const fp of brands) addLive(`${newPath}/${fp.brand}`);
    }
  }

  // Also carry forward any previously-redirected sub-paths (e.g. a brand landing page whose
  // category was renamed a second time).
  for (const after of afterCats) {
    const oldPath = beforePaths.get(after.id);
    const newPath = afterPaths.get(after.id);
    if (!oldPath || !newPath || oldPath === newPath) continue;
    const live = categoryIsPublic(after.id, afterById);
    const prefix = `${oldPath}/`;
    for (const r of existingRedirects) {
      if (!r.to_path.startsWith(prefix)) continue;
      if (changedCategoryOldPaths.has(r.to_path)) continue;
      const suffix = r.to_path.slice(prefix.length);
      if (suffix) addMove(r.to_path, `${newPath}/${suffix}`, live);
    }
  }

  return { moves, livePaths: [...livePaths] };
}

/**
 * Plans redirect deletions, updates, and creations for automatic slug changes and live-path reuse
 * (issue 852, issue 1042). Enforces three invariants:
 * 1. Live paths always win: any existing redirect whose `from_path` is in `livePaths` is deleted.
 *    A move's destination is not live on its own. Callers pass only paths that have a public page
 *    (a published product, or a category that is active and visible), so a draft keeps the redirect.
 * 2. One hop only: if `A → B` exists and `B → C` is added, `A` is updated to `A → C` (no chains).
 *    Nor does a page of the shop itself (/cart) ever get one: staff can still add it by hand.
 * 3. No loops / self-redirects: never creates `X → X`, and breaks any cycle that would appear.
 */
export function planRedirectSync(
  existing: readonly RedirectRow[],
  moves: readonly RedirectPair[],
  livePaths: readonly string[] = [],
): RedirectSyncPlan {
  const existingById = new Map(existing.map((r) => [r.id, r]));
  const state = new Map<string, { id: string | null; from_path: string; to_path: string }>(
    existing.map((r) => [r.from_path, { ...r }]),
  );

  const live = new Set<string>();
  for (const p of livePaths) {
    const norm = normalizeRedirectPath(p);
    if (norm) live.add(norm);
  }

  // 1. Live paths always win: remove any stale redirect that would shadow a live page.
  for (const p of live) state.delete(p);

  // 2. Apply each move while keeping every rule at one hop with no cycles.
  for (const m of moves) {
    const from = normalizeRedirectPath(m.from_path);
    const to = normalizeRedirectPath(m.to_path);
    if (!from || !to || from === to || !canRedirectFrom(from) || live.has(from)) continue;
    if (isShopPage(from.slice(1))) continue;

    const target = followRedirectTarget(state, to, from);
    if (target === from) continue;

    for (const [k, row] of [...state.entries()]) {
      if (row.to_path !== from) continue;
      if (row.from_path === target) {
        state.delete(k);
      } else {
        state.set(k, { ...row, to_path: target });
      }
    }

    const cur = state.get(from);
    state.set(from, { id: cur?.id ?? null, from_path: from, to_path: target });
  }

  // 3. Diff final state against the rows currently in the table.
  const survivingIds = new Set<string>();
  const toUpdate: { before: RedirectRow; to_path: string }[] = [];
  const toCreate: RedirectPair[] = [];

  for (const row of state.values()) {
    if (row.id) {
      survivingIds.add(row.id);
      const orig = existingById.get(row.id)!;
      if (orig.to_path !== row.to_path) {
        toUpdate.push({ before: orig, to_path: row.to_path });
      }
    } else {
      toCreate.push({ from_path: row.from_path, to_path: row.to_path });
    }
  }

  const toDelete = existing.filter((r) => !survivingIds.has(r.id));
  return { toDelete, toUpdate, toCreate };
}
