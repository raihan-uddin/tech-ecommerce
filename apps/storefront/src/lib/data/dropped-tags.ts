import "server-only";
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { tagsManifest } from "next/dist/server/lib/incremental-cache/tags-manifest.external";
import { z } from "zod";

// Which cache tags were dropped, and when, kept across a restart (issue 2057). Next has the list in
// memory only, but its stored pages are on disk: after a restart of the same container every page
// dropped before it, and not made again yet, was served as it was. So the list is saved beside the
// pages at each drop and read again at start, before the first visitor. A new container has neither.
//
// Never in the way: a failed save is a log line, and the next one saves the whole list again. Until
// then the file is empty, which means "every page is old": the list before it lacks the newest drop.

/** Beside Next's own data cache; the server's working folder is the app's (server.js). */
const file = () => join(process.cwd(), ".next/cache/dropped-tags.json");

/** The newest ones. A shop has some thousands: products, categories and the shared ones. */
const MAX_TAGS = 10_000;
/** Next puts this tag on every page and read: dropped, everything made before that time is old. */
const EVERYTHING = "_N_T_/layout";
/** Next takes a drop into its list at the end of the request that asks for it. */
const SAVE_AFTER_MS = 100;

type Times = { stale?: number; expired?: number };
const droppedAt = ({ stale, expired }: Times) => stale ?? expired ?? 0;

export function saveDroppedTags(): void {
  // Written whole, then swapped: a crash leaves the file before, never half of one.
  const next = `${file()}.new`;
  try {
    const newest = [...tagsManifest].sort(([, a], [, b]) => droppedAt(b) - droppedAt(a));
    const saved = new Map(newest.slice(0, MAX_TAGS));
    // The ones left out must not bring a page back: all that was made before them is old then.
    const left = newest[MAX_TAGS];
    if (left) {
      const at = Math.max(droppedAt(left[1]), saved.get(EVERYTHING)?.expired ?? 0);
      saved.set(EVERYTHING, { stale: at, expired: at });
    }
    mkdirSync(dirname(next), { recursive: true });
    writeFileSync(next, JSON.stringify(Object.fromEntries(saved)));
    renameSync(next, file());
  } catch (err) {
    console.error("dropped pages: the list could not be saved for a restart", err);
    try {
      rmSync(next, { recursive: true, force: true });
      writeFileSync(file(), "");
    } catch {
      // The disk takes nothing at all; the line above says so.
    }
  }
}

let timer: ReturnType<typeof setTimeout> | undefined;
const saveNow = () => {
  clearTimeout(timer);
  timer = undefined;
  process.off("exit", saveNow);
  saveDroppedTags();
};
/**
 * After `revalidateTag`: several drops at once are saved once. A stop before that (a deploy) saves on
 * the way out. That is asked for here, not at start: the build gives each caller its own copy of
 * this file's variables.
 */
export function saveDroppedTagsSoon(): void {
  if (timer) return;
  timer = setTimeout(saveNow, SAVE_AFTER_MS);
  process.once("exit", saveNow);
}

const time = z.number().positive();
const savedTags = z.record(
  z.string(),
  z.union([z.object({ stale: time, expired: time.optional() }), z.object({ expired: time })]),
);

/** At start (instrumentation-node.ts). */
export function loadDroppedTags(): void {
  try {
    const saved = savedTags.parse(JSON.parse(readFileSync(file(), "utf8")));
    for (const [tag, times] of Object.entries(saved)) tagsManifest.set(tag, times);
    // Next counts a drop only once its time has come: until then the old pages are served.
    const last = Object.values(saved).reduce((max, t) => Math.max(max, droppedAt(t)), 0);
    if (last > Date.now()) {
      console.error(
        `dropped pages: the clock was set back, a drop is saved for ${new Date(last).toISOString()}`,
      );
    }
  } catch (err) {
    // No file: a new container, or no drop yet.
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return;
    // Nobody knows which pages were dropped: all of them are made again at their next visit.
    console.error("dropped pages: the saved list cannot be read, every stored page is old", err);
    const now = Date.now();
    tagsManifest.set(EVERYTHING, { stale: now, expired: now });
    // Or the next start would make every page again too.
    saveDroppedTags();
  }
}
