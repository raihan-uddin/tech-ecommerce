import type { MedusaResponse } from "@medusajs/framework/http";
import { MedusaError } from "@medusajs/framework/utils";
import { loadPalettes } from "./client";
import { validateSetting } from "./settings/schemas";
import { logoProblem } from "./theme-logos";

// Theme drafts, versions and rollback (issue 354). Two more `shop_setting` rows next to `theme`
// (no migration). Neither is a setting key, so `/admin/settings/:key` refuses both: they are read
// and written only through `/admin/theme/*`.

export type ThemeValue = Record<string, unknown>;

/** The saved, unpublished theme. One per shop; publishing or discarding removes it. */
export const THEME_DRAFT_KEY = "theme_draft";
/** Published versions, newest first. */
export const THEME_VERSIONS_KEY = "theme_versions";
/** Versions kept; the oldest is dropped when a new one is added. */
export const MAX_THEME_VERSIONS = 20;
/** Longest version note, in characters. */
export const MAX_NOTE_LENGTH = 140;

export type ThemeDraft = {
  value: ThemeValue;
  updated_by: string | null;
  updated_by_email: string | null;
  updated_at: string;
};

export type ThemeVersion = {
  version: number;
  value: ThemeValue;
  note: string;
  by: string | null;
  by_email: string | null;
  at: string;
  /** Set when this version re-published an older one. */
  rollback_of: number | null;
};

export type ThemeVersions = { next: number; items: ThemeVersion[] };

export const EMPTY_VERSIONS: ThemeVersions = { next: 1, items: [] };

/** The stored list, or an empty one when nothing was published through versions yet. */
export function readVersions(raw: unknown): ThemeVersions {
  if (!raw || typeof raw !== "object") return EMPTY_VERSIONS;
  const r = raw as Partial<ThemeVersions>;
  const items = Array.isArray(r.items) ? r.items : [];
  const top = items.reduce((m, v) => Math.max(m, Number(v?.version) || 0), 0);
  const next = Number.isInteger(r.next) && (r.next as number) > top ? (r.next as number) : top + 1;
  return { next, items };
}

/** Adds `entry` as the next version (newest first) and keeps the last `MAX_THEME_VERSIONS`. */
export function addVersion(
  list: ThemeVersions,
  entry: Omit<ThemeVersion, "version">,
): { list: ThemeVersions; version: number } {
  const version = list.next;
  const items = [{ ...entry, version }, ...list.items].slice(0, MAX_THEME_VERSIONS);
  return { list: { next: version + 1, items }, version };
}

/** A version note: trimmed text up to `MAX_NOTE_LENGTH`; empty when `required` is false. */
export function readNote(
  raw: unknown,
  required: boolean,
): { ok: true; note: string } | { ok: false; error: string } {
  if (raw !== undefined && raw !== null && typeof raw !== "string") {
    return { ok: false, error: "note: text expected" };
  }
  const note = (raw ?? "").replace(/\s+/g, " ").trim();
  if (required && !note) return { ok: false, error: "note: write a short note for this version" };
  if (note.length > MAX_NOTE_LENGTH) {
    return { ok: false, error: `note: at most ${MAX_NOTE_LENGTH} characters` };
  }
  return { ok: true, note };
}

/**
 * The theme as it would be saved: the shared schema (curated options only) and one of this
 * client's designed palettes. The same check as `POST /admin/settings/theme`.
 */
export async function checkTheme(
  raw: unknown,
): Promise<{ ok: true; value: ThemeValue } | { ok: false; error: string }> {
  const check = validateSetting("theme", raw);
  if (!check.ok) return check;
  if (!(await loadPalettes()).some((p) => p.id === check.value.palette)) {
    return { ok: false, error: "palette: not one of this shop's" };
  }
  // Uploaded logos (issue 357): still on this shop's media host and still an image. A rollback to
  // a version whose logo was deleted is refused instead of publishing a broken image.
  const logos = await logoProblem(check.value.logos, process.env.S3_FILE_URL);
  if (logos) return { ok: false, error: logos };
  return { ok: true, value: check.value };
}

/** The staff member's email at the time of the change, shown in the version list. */
export async function staffEmail(
  container: { resolve: <T>(key: string) => T },
  userId: string | null,
): Promise<string | null> {
  if (!userId) return null;
  try {
    const users = container.resolve<{
      retrieveUser(id: string): Promise<{ email?: string | null }>;
    }>("user");
    return (await users.retrieveUser(userId)).email ?? null;
  } catch {
    return null;
  }
}

/** Answer of a theme write that waited too long for the theme lock (issue 1420). */
export const THEME_LOCK_BUSY = "Another publish is running, try again";

/** Thrown by `withThemeLock` after its wait; nothing was changed. */
export class ThemeLockBusyError extends MedusaError {
  constructor() {
    super(MedusaError.Types.CONFLICT, THEME_LOCK_BUSY);
  }
}

/**
 * Runs a theme write for a route: `undefined` after answering `409` with `THEME_LOCK_BUSY` when
 * the lock stayed taken (Medusa's error handler would replace the message), else its result.
 */
export async function orThemeBusy<T>(res: MedusaResponse, work: Promise<T>) {
  try {
    return await work;
  } catch (e) {
    if (!(e instanceof ThemeLockBusyError)) throw e;
    res.status(409).json({ type: "conflict", message: THEME_LOCK_BUSY });
    return undefined;
  }
}
