import "server-only";
import { FetchError } from "@medusajs/js-sdk";
import { serverEnv } from "../env.ts";
import { medusa } from "../medusa.ts";
import { SLOW_READ_LIMIT_MS, withReadLimit } from "../read-limit.ts";
import { MedusaUnavailableError } from "../unavailable.ts";
import { lastGood } from "./last-good.ts";

export { MedusaUnavailableError };

export const SAFETY_REVALIDATE_SECONDS = 600;

type StoreGetOptions = {
  query?: Record<string, unknown>;
  /** Gives up after this long (MedusaUnavailableError) instead of holding the render. */
  timeoutMs?: number;
} & (
  | {
      /** Next.js cache tags; the response is cached until one of them is revalidated (ADR 0006). */
      tags: string[];
      noStore?: false;
      /** Seconds until the entry expires on its own, when sooner than the safety net. */
      revalidate?: number;
    }
  | {
      /** Never cached: free-text queries (search) must not grow the data cache. */
      noStore: true;
      /** A page of the whole catalogue (sitemaps, feeds): the longer read limit (read-limit.ts). */
      slow?: boolean;
      tags?: never;
      revalidate?: never;
    }
);

/**
 * GET a Store API route through the JS SDK, cached with tags.
 * Returns null for 404 (callers turn it into notFound()); network errors and 5xx become
 * MedusaUnavailableError; other errors (4xx = our bug) are rethrown unchanged. A tagged read answers
 * with its last good answer instead of MedusaUnavailableError when it has one (last-good.ts).
 */
export async function storeGet<T>(path: string, options: StoreGetOptions): Promise<T | null> {
  if (options.noStore) {
    if (options.slow) return withReadLimit(SLOW_READ_LIMIT_MS, () => read<T>(path, options));
    return read<T>(path, options);
  }
  return lastGood(`${path} ${JSON.stringify(options.query ?? {})}`, () => read<T>(path, options));
}

async function read<T>(path: string, options: StoreGetOptions): Promise<T | null> {
  if (!serverEnv().MEDUSA_PUBLISHABLE_KEY) {
    throw new MedusaUnavailableError("MEDUSA_PUBLISHABLE_KEY is not set");
  }
  const unavailable = (message: string, cause: unknown) => {
    const error = new MedusaUnavailableError(`Medusa ${path}: ${message}`, { cause });
    error.retry = () => read(path, { query: options.query, noStore: true });
    return error;
  };
  try {
    return await medusa().client.fetch<T>(path, {
      method: "GET",
      query: options.query,
      ...(options.timeoutMs ? { signal: AbortSignal.timeout(options.timeoutMs) } : {}),
      ...(options.noStore
        ? { cache: "no-store" as const }
        : {
            cache: "force-cache" as const,
            // Tags give instant updates; the 10-minute expiry is a safety net if a webhook is lost.
            next: {
              tags: options.tags,
              revalidate: Math.min(
                options.revalidate ?? SAFETY_REVALIDATE_SECONDS,
                SAFETY_REVALIDATE_SECONDS,
              ),
            },
          }),
    });
  } catch (err) {
    if (err instanceof FetchError) {
      if (err.status === 404) return null;
      if (err.status === undefined || err.status >= 500) {
        throw unavailable(`${err.status ?? ""} ${err.message}`, err);
      }
      throw err;
    }
    // fetch() itself failed: DNS, refused connection, timeout.
    if (err instanceof TypeError || (err instanceof DOMException && err.name === "TimeoutError")) {
      throw unavailable(err.message, err);
    }
    throw err;
  }
}
