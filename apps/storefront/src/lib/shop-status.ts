import "server-only";
import { backendUrl } from "./backend-path.ts";

/** The backend gives its database and Redis 2 s each, side by side: a little more than that. */
const WAIT_MS = 4_000;
/** How long one answer is used for everybody, so many calls cost the servers one check. */
const KEEP_MS = 5_000;

let last: { until: number; ok: boolean } | undefined;
let running: Promise<boolean> | undefined;

async function ask(): Promise<boolean> {
  try {
    const res = await fetch(backendUrl("/ready"), {
      cache: "no-store",
      redirect: "manual",
      signal: AbortSignal.timeout(WAIT_MS),
    });
    await res.body?.cancel();
    return res.status === 200;
  } catch {
    return false;
  }
}

/** Whether the shop reaches its backend, and the backend its database and Redis (issue 1872). */
export async function shopWorks(): Promise<boolean> {
  if (last && Date.now() < last.until) return last.ok;
  running ??= ask()
    .then((ok) => {
      last = { until: Date.now() + KEEP_MS, ok };
      return ok;
    })
    .finally(() => {
      running = undefined;
    });
  return running;
}
