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
