import type { Payload } from "payload";
import { cmsSecret, sign } from "../lib/revalidate.ts";

// The CMS container tells the shop's container that published content changed (issue 586): a signed
// POST to STOREFRONT_INTERNAL_URL (Caddy's internal port), which names cache tags and nothing else.
// Off unless that address and CMS_REVALIDATE_SECRET are both set. Never holds up or fails a save;
// if every try fails, the shop's 10-minute refresh is the net.

/** In milliseconds. Tests shorten them. */
export const signalTimes = {
  /** How often, and for how long, a save is looked for in the database. */
  check: 1000,
  checkLimit: 30_000,
  /** At most one signal in this time; changes meanwhile go together in the next one. */
  pause: 20_000,
  /** Waits after a failed signal (the last one repeats), until the change is `giveUp` old. */
  retry: [5000, 30_000, 60_000, 120_000],
  giveUp: 10 * 60_000,
};

const wait = (ms: number) => new Promise<void>((resolve) => void setTimeout(resolve, ms).unref());

/** Tags the shop has not confirmed yet, with the time of their last change. */
const waiting = new Map<string, number>();
let sending = false;

/** Null when the shop dropped the tags, else why not. */
async function send(tags: string[], base: string, secret: string): Promise<string | null> {
  const body = JSON.stringify({ tags });
  const timestamp = String(Math.floor(Date.now() / 1000));
  try {
    const res = await fetch(new URL("/api/revalidate", base), {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-revalidate-timestamp": timestamp,
        "x-revalidate-signature": sign(secret, timestamp, body),
      },
      body,
      signal: AbortSignal.timeout(5000),
    });
    return res.ok ? null : `answered ${res.status}`;
  } catch (err) {
    return (err as Error).name;
  }
}

/** The only sender of this process: one signal at a time, until nothing is waiting. */
async function sendWaiting(base: string, secret: string, warn: (message: string) => void) {
  if (sending) return;
  sending = true;
  try {
    let failures = 0;
    while (waiting.size) {
      const batch = new Map(waiting);
      waiting.clear();
      const problem = await send([...batch.keys()], base, secret);
      if (problem === null) {
        failures = 0;
        await wait(signalTimes.pause);
        continue;
      }
      if (failures === 0) warn(`[shop signal] ${problem}, trying again`);
      for (const [tag, changedAt] of batch) {
        if (waiting.has(tag)) continue; // changed again meanwhile
        if (Date.now() - changedAt < signalTimes.giveUp) waiting.set(tag, changedAt);
        else warn(`[shop signal] gave up on ${tag}: ${problem}`);
      }
      await wait(signalTimes.retry[Math.min(failures++, signalTimes.retry.length - 1)]!);
    }
  } finally {
    sending = false;
  }
}

/**
 * Signals `tag` once `isSaved` says that the change can be read from outside the save's
 * transaction. Payload runs its hooks before it commits: a signal sent from the hook could make
 * the shop read the old text again and keep it for 10 minutes. A change that does not appear was
 * rolled back, and nothing is sent.
 */
export async function signalShop(
  payload: Pick<Payload, "logger">,
  tag: string,
  isSaved: () => Promise<boolean>,
): Promise<void> {
  const warn = (message: string) => payload.logger.warn(message);
  const base = process.env.STOREFRONT_INTERNAL_URL;
  const secret = cmsSecret(process.env, warn);
  if (!base || !secret) return;
  for (const end = Date.now() + signalTimes.checkLimit; ;) {
    if (await isSaved().catch(() => false)) break;
    if (Date.now() >= end) return;
    await wait(signalTimes.check);
  }
  waiting.set(tag, Date.now());
  await sendWaiting(base, secret, warn);
}
