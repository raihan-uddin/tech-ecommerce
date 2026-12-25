import "server-only";
import { serverEnv } from "../env.ts";
import { sign } from "../revalidate.ts";
import { checkReturn } from "./last-good.ts";
import { tags } from "./tags.ts";

// Notices the backend's return without a visitor (issue 1940) and drops the pages made meanwhile.

const TICK_MS = 5_000;

/** Next drops tags only inside a request, so this server calls its own signed route. */
export async function dropKeptPages(): Promise<void> {
  const secret = serverEnv().REVALIDATE_SECRET;
  // Not set: no change signal reaches this server either, its pages live by their times alone.
  if (!secret) return;
  const body = JSON.stringify({ tags: [tags.kept] });
  const timestamp = String(Math.floor(Date.now() / 1000));
  const res = await fetch(`http://127.0.0.1:${process.env.PORT || 3000}/api/revalidate`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-revalidate-timestamp": timestamp,
      "x-revalidate-signature": sign(secret, timestamp, body),
    },
    body,
    signal: AbortSignal.timeout(TICK_MS),
  });
  if (!res.ok) throw new Error(`/api/revalidate answered ${res.status}`);
}

/** Started once per process (instrumentation-node.ts). */
export function startReturnWatch(): void {
  setInterval(() => {
    checkReturn(dropKeptPages).catch((err: unknown) =>
      console.error("backend back, but its pages could not be dropped (tried again)", err),
    );
  }, TICK_MS).unref();
}
