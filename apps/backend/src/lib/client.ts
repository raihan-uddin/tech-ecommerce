import type { SeedClient } from "./seed-store";

/**
 * Loads and validates clients/<CLIENT>/client.json with @technova/clients. That package is
 * TypeScript ESM; Node 26 loads it natively (type stripping + require(esm)), so it is imported
 * by a non-literal specifier that tsc does not follow into the backend's CommonJS program.
 */
export async function loadClient(id = process.env.CLIENT): Promise<SeedClient> {
  const specifier: string = "@technova/clients";
  const clients = (await import(specifier)) as { loadClient(id?: string): SeedClient };
  return clients.loadClient(id);
}

export type Palette = { id: string; label: string; figmaMode: string };

/** The client's curated colour palettes (clients/<CLIENT>/theme.json), read once per process. */
let palettes: Promise<Palette[]> | undefined;
export function loadPalettes(): Promise<Palette[]> {
  const specifier: string = "@technova/clients";
  palettes ??= (import(specifier) as Promise<{ loadPalettes(): Palette[] }>).then((c) =>
    c.loadPalettes(),
  );
  return palettes;
}

export type FilterPageRef = { category: string; brand: string };

/**
 * The client's curated category + brand landing pages (clients/<CLIENT>/filter-pages.json), or []
 * when CLIENT is unset or the client has no file. Cached per CLIENT value.
 */
const filterPagesByClient = new Map<string, Promise<FilterPageRef[]>>();
export function loadFilterPages(id = process.env.CLIENT): Promise<FilterPageRef[]> {
  if (!id) return Promise.resolve([]);
  let pending = filterPagesByClient.get(id);
  if (!pending) {
    const specifier: string = "@technova/clients";
    pending = (import(specifier) as Promise<{ loadFilterPages(id?: string): FilterPageRef[] }>)
      .then((c) => c.loadFilterPages(id))
      .catch(() => []);
    filterPagesByClient.set(id, pending);
  }
  return pending;
}
