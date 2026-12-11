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

export type ClientFilterPage = {
  category: string;
  brand: string;
  intro: { en: string; bn: string };
};

/**
 * The client's starting filter landing pages (clients/<CLIENT>/filter-pages.json; [] without a
 * file), for the catalogue import. A wrong entry throws, so the import stops before it writes.
 */
export async function loadFilterPages(id = process.env.CLIENT): Promise<ClientFilterPage[]> {
  const specifier: string = "@technova/clients";
  const clients = (await import(specifier)) as {
    loadFilterPages(id?: string): ClientFilterPage[];
  };
  return clients.loadFilterPages(id);
}
