/** Next sends a server error to the browser as its digest only. */
export const UNAVAILABLE_DIGEST = "MEDUSA_UNAVAILABLE";

/** Medusa is down, unreachable or not configured. Pages show the "temporarily unavailable" state. */
export class MedusaUnavailableError extends Error {
  override name = "MedusaUnavailableError";
  digest = UNAVAILABLE_DIGEST;
  /** Asks the failed read again, uncached (last-good.ts). */
  retry?: () => Promise<unknown>;
}

/**
 * Whether a backend read failed and none has answered since (data/last-good.ts, issue 1940): a
 * page made now may show old prices. Here for the proxy, whose bundle cannot take that file.
 */
export const madeFromOldAnswers = (): boolean =>
  !!(globalThis as { __tnLastGood?: { failed: { size: number } } }).__tnLastGood?.failed.size;

/**
 * Whether `err` is one. By name, never `instanceof`: in a build each bundle has its own copy of the
 * class, and a read asked again by the timer (last-good.ts) throws the pages' copy.
 */
export const isMedusaUnavailable = (err: unknown): err is MedusaUnavailableError =>
  err instanceof Error && err.name === "MedusaUnavailableError";

/**
 * Whether an error page is shown because the backend is away (issue 1940). A cached page that asks
 * to be rendered per request instead of caching a degraded one (`connection()`) ends in Next's own
 * DYNAMIC_SERVER_USAGE.
 */
export const isUnavailable = (error: { digest?: string | undefined }): boolean =>
  error.digest === UNAVAILABLE_DIGEST || error.digest === "DYNAMIC_SERVER_USAGE";
