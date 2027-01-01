import { adminFetch } from "./admin-fetch.ts";
import { ApiError } from "./api-state.ts";

// The writes of one save of a coupon or a campaign (issue 2429): the server refuses one that does
// not start from the record as it is (apps/backend/src/lib/record-version.ts).

/** Someone else changed the record after this page read it: nothing (more) was written. */
export class Stale extends Error {}

/** Medusa's answer, with the record's version then. None: the server, or this role, has none. */
export type Versioned = { version?: string };

/** The server said no, so nothing was written. Any other failure may be a lost answer. */
const refused = (err: unknown) =>
  err instanceof ApiError && err.status >= 400 && err.status < 500 && err.status !== 408;

/** Whether a failed write may have been saved all the same: its answer was lost. */
export const perhapsWritten = (err: unknown) => (err as { perhaps?: boolean }).perhaps === true;

/** Each write says from which version it starts, and the answer has the next one. */
export function versionedWriter(version: string | undefined) {
  return async <T>(path: `/admin/${string}`, body: Record<string, unknown>): Promise<T> => {
    try {
      const answer = await adminFetch<T & Versioned>(path, {
        method: "POST",
        body: { ...body, ...(version ? { expected_version: version } : {}) },
      });
      version = answer.version;
      return answer;
    } catch (err) {
      const changed =
        err instanceof ApiError &&
        (err.code === "promotion_changed" || err.code === "price_list_changed");
      if (changed) throw new Stale();
      throw refused(err) ? err : Object.assign(err as Error, { perhaps: true });
    }
  };
}
