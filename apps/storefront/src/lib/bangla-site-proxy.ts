import { serverEnv } from "./env.ts";
import { metaPixelId } from "./meta-pixel.ts";
import { waitAtMost } from "./wait-at-most.ts";

// The published Bangla site switch for the proxy (issue 1435): while it is off, /bn/… answers 302
// to the same page in English. Kept a minute in memory, like the top-level categories
// (lib/top-categories.ts); a theme publish drops it (api/revalidate), so the next request waits
// (at most WAIT_MS) for the new value. If the backend cannot answer, the last value stays; with
// none, the Bangla site is on (the client's build decides, today's behaviour).
// The same answer says whether the shop has a Meta pixel id (issue 558), for the proxy's CSP.

const TTL_MS = 60_000;
const TIMEOUT_MS = 2000;
const WAIT_MS = 300;

// On globalThis: the proxy and the route handlers are separate bundles in one process, and the
// revalidate route must be able to drop the proxy's copy (`forgetBanglaSite`).
const store = ((globalThis as { __tnBanglaSite?: State }).__tnBanglaSite ??= {});
interface State {
  cached?: { at: number; on: boolean; pixel: boolean };
  loading?: Promise<void>;
  forgotten?: boolean;
}

/** The switch from a `GET /store/settings/storefront` answer; absent = on. */
export function banglaSiteFlag(body: unknown): boolean {
  const flag = (body as { storefront?: { theme?: { flags?: { bangla_site?: unknown } } } } | null)
    ?.storefront?.theme?.flags?.bangla_site;
  return flag !== false;
}

/** `/bn` and `/bn/…`. */
export function isBanglaPath(pathname: string): boolean {
  return pathname === "/bn" || pathname.startsWith("/bn/");
}

/**
 * A /bn path the proxy lets through while the Bangla site is off: a guide article, which may be
 * written in Bangla only (the CMS has no English fallback). The page itself redirects to English
 * when the article has an English version (lib/cms/article-page.ts).
 */
export function mayBeBanglaOnly(pathname: string): boolean {
  return /^\/bn\/guides\/[^/]+$/.test(pathname);
}

/** The English page of a /bn path: `/bn` → `/`, `/bn/cctv-camera` → `/cctv-camera`. */
export function englishPath(pathname: string): string {
  return pathname.slice("/bn".length) || "/";
}

async function load(): Promise<void> {
  const env = serverEnv();
  try {
    const res = await fetch(
      `${env.MEDUSA_BACKEND_URL.replace(/\/$/, "")}/store/settings/storefront`,
      {
        headers: env.MEDUSA_PUBLISHABLE_KEY
          ? { "x-publishable-api-key": env.MEDUSA_PUBLISHABLE_KEY }
          : {},
        cache: "no-store",
        signal: AbortSignal.timeout(TIMEOUT_MS),
      },
    );
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const body = (await res.json()) as {
      storefront?: { analytics?: { meta_pixel_id?: string | null } };
    } | null;
    store.cached = {
      at: Date.now(),
      on: banglaSiteFlag(body),
      pixel: metaPixelId(body?.storefront?.analytics) !== null,
    };
  } catch (err) {
    console.error("bangla site: could not load the switch", err);
    store.cached = {
      at: Date.now(),
      on: store.cached?.on ?? true,
      pixel: store.cached?.pixel ?? false,
    };
  }
}

/** Only the first request (or the first after a publish) waits. */
async function current(): Promise<State["cached"]> {
  const { cached } = store;
  if (!cached || store.forgotten || Date.now() - cached.at >= TTL_MS) {
    const wait = !cached || store.forgotten;
    store.forgotten = false;
    store.loading ??= load().finally(() => {
      store.loading = undefined;
    });
    if (wait) await waitAtMost(store.loading, WAIT_MS);
  }
  return store.cached;
}

/** The published switch. */
export async function banglaSiteLive(): Promise<boolean> {
  return (await current())?.on ?? true;
}

/** Whether a Meta pixel id is saved: a fact of the shop, the same for every visitor (ADR 0006). */
export async function metaPixelSaved(): Promise<boolean> {
  return (await current())?.pixel ?? false;
}

/** Drops the value after a theme publish (api/revalidate `settings` or `theme`). */
export function forgetBanglaSite(): void {
  store.forgotten = true;
}
