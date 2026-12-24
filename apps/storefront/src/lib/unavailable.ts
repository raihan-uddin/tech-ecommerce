/** Next sends a server error to the browser as its digest only. */
const DIGEST = "MEDUSA_UNAVAILABLE";

/** Medusa is down, unreachable or not configured. Pages show the "temporarily unavailable" state. */
export class MedusaUnavailableError extends Error {
  override name = "MedusaUnavailableError";
  digest = DIGEST;
  /** Asks the failed read again, uncached (last-good.ts). */
  retry?: () => Promise<unknown>;
}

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
  error.digest === DIGEST || error.digest === "DYNAMIC_SERVER_USAGE";
