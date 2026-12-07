// Per-client message overrides (issue 1069): clients/<CLIENT>/messages/<locale>.json holds only
// the keys a client words differently. They are checked and inlined at build (next.config.ts
// TN_MESSAGES, lib/site-load.ts) and merged over the shared catalogue here. A client without
// override files gets the shared catalogue object itself, untouched.

type Tree = { [key: string]: unknown };

const overrides: Record<string, Tree | undefined> = JSON.parse(process.env.TN_MESSAGES ?? "{}");

/** `base` with the override's leaves replaced. `base` is not changed. */
export function mergeMessages<T>(base: T, override: Tree | undefined): T {
  if (!override) return base;
  const out: Tree = { ...(base as Tree) };
  for (const [key, value] of Object.entries(override)) {
    out[key] = typeof value === "string" ? value : mergeMessages(out[key], value as Tree);
  }
  return out as T;
}

/** The shared catalogue of `locale` with the active client's overrides applied. */
export const withOverrides = <T>(locale: string, base: T): T =>
  mergeMessages(base, overrides[locale]);
