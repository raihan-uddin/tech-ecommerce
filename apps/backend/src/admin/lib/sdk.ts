import Medusa, { FetchError } from "@medusajs/js-sdk";

/**
 * One SDK client for every admin extension (#278). The admin is served by the backend itself
 * (`/app`), so requests go to the same origin with the staff session cookie.
 */
export const sdk = new Medusa({ baseUrl: "/", auth: { type: "session" } });

type Query = Record<string, string | number | boolean | undefined>;

export function apiGet<T>(path: string, query?: Query): Promise<T> {
  return sdk.client.fetch<T>(path, { method: "GET", query: clean(query) });
}

export function apiPost<T>(path: string, body: Record<string, unknown>): Promise<T> {
  return sdk.client.fetch<T>(path, { method: "POST", body });
}

export function apiDelete<T>(path: string): Promise<T> {
  return sdk.client.fetch<T>(path, { method: "DELETE" });
}

/** Drops empty filter values so they are not sent as `?x=`. */
export function clean(query?: Query): Query | undefined {
  if (!query) return undefined;
  return Object.fromEntries(
    Object.entries(query).filter(([, v]) => v !== undefined && v !== ""),
  ) as Query;
}

/** The backend route is not deployed yet (screens show "API pending" instead of an error). */
export function isApiMissing(err: unknown): boolean {
  return err instanceof FetchError && err.status === 404;
}

/** The server's readable reason (our guard returns `{message}` on 400/403). */
export function errorMessage(err: unknown): string {
  return err instanceof Error && err.message ? err.message : "Something went wrong. Try again.";
}
