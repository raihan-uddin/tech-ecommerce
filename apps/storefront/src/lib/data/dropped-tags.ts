import "server-only";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { tagsManifest } from "next/dist/server/lib/incremental-cache/tags-manifest.external";

// Which cache tags were dropped, and when, kept across a restart (issue 2057). Next has the list in
// memory only, but its stored pages are on disk: after a restart of the same container every page
// dropped before it, and not made again yet, was served as it was. So the list is saved beside the
// pages at each drop and read again at start, before the first visitor. A new container has neither.
//
// Never in the way: without the file, or with one that cannot be read or written, the shop works
// as it did before.

/** Beside Next's own data cache; the server's working folder is the app's (server.js). */
const file = () => join(process.cwd(), ".next/cache/dropped-tags.json");

/** Next can serve a stored page this long (its `expireTime`); an older drop has no page left. */
const MAX_AGE_MS = 365 * 24 * 60 * 60_000;
/** The newest ones. A shop has some thousands: products, categories and the shared ones. */
const MAX_TAGS = 10_000;
/** Next takes a drop into its list at the end of the request that asks for it. */
const SAVE_AFTER_MS = 100;

type Times = { stale?: number; expired?: number };
const droppedAt = ({ stale, expired }: Times) => stale ?? expired ?? 0;

export function saveDroppedTags(): void {
  try {
    const entries = [...tagsManifest]
      .filter(([, times]) => droppedAt(times) > Date.now() - MAX_AGE_MS)
      .sort(([, a], [, b]) => droppedAt(b) - droppedAt(a))
      .slice(0, MAX_TAGS);
    // A crash while writing leaves the file before, never half of one.
    const next = `${file()}.new`;
    mkdirSync(dirname(next), { recursive: true });
    writeFileSync(next, JSON.stringify(Object.fromEntries(entries)));
    renameSync(next, file());
  } catch (err) {
    console.error("dropped pages: the list could not be saved for a restart", err);
  }
}

let timer: ReturnType<typeof setTimeout> | undefined;
/** After `revalidateTag`: several drops at once are saved once. */
export function saveDroppedTagsSoon(): void {
  timer ??= setTimeout(() => {
    timer = undefined;
    saveDroppedTags();
  }, SAVE_AFTER_MS);
}

/** At start (instrumentation-node.ts). */
export function loadDroppedTags(): void {
  let saved: Record<string, Record<string, unknown> | null> | null;
  try {
    saved = JSON.parse(readFileSync(file(), "utf8"));
  } catch (err) {
    // No file: a new container, or no drop yet.
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") {
      console.error("dropped pages: the saved list could not be read", err);
    }
    return;
  }
  const time = (value: unknown) => (typeof value === "number" && value > 0 ? value : undefined);
  for (const [tag, times] of Object.entries(saved ?? {})) {
    const [stale, expired] = [time(times?.stale), time(times?.expired)];
    if (stale === undefined && expired === undefined) continue;
    tagsManifest.set(tag, {
      ...(stale === undefined ? {} : { stale }),
      ...(expired === undefined ? {} : { expired }),
    });
  }
}
