import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { clientSchema, type Client, type FeatureFlag } from "./schema.ts";

export { clientSchema, featureFlagsSchema, type Client, type FeatureFlag } from "./schema.ts";
export * from "./settings.ts";

/** Repo-level `clients/` folder. */
export const defaultClientsDir = fileURLToPath(new URL("../../../clients/", import.meta.url));

export class ClientConfigError extends Error {
  override name = "ClientConfigError";
}

/** Ids of every folder in `clients/` that has a client.json. */
export function listClients(dir = defaultClientsDir): string[] {
  return readdirSync(dir, { withFileTypes: true })
    .filter((d) => d.isDirectory() && existsSync(join(dir, d.name, "client.json")))
    .map((d) => d.name)
    .sort();
}

/** Parse and validate one client's config. Throws ClientConfigError with a readable message. */
export function parseClient(raw: unknown, source = "client.json"): Client {
  const result = clientSchema.safeParse(raw);
  if (!result.success) {
    throw new ClientConfigError(`Invalid ${source}:\n${z.prettifyError(result.error)}`);
  }
  return result.data;
}

/** Load the client selected by the CLIENT env var (or an explicit id). */
export function loadClient(id = process.env.CLIENT, dir = defaultClientsDir): Client {
  if (!id) {
    throw new ClientConfigError(
      `CLIENT is not set. Use one of: ${listClients(dir).join(", ")} (e.g. CLIENT=<id> pnpm build)`,
    );
  }
  const file = join(dir, id, "client.json");
  if (!existsSync(file)) {
    throw new ClientConfigError(
      `Unknown client "${id}": ${file} not found. Known: ${listClients(dir).join(", ")}`,
    );
  }
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(file, "utf8"));
  } catch (err) {
    throw new ClientConfigError(`${file} is not valid JSON: ${(err as Error).message}`);
  }
  const client = parseClient(raw, file);
  if (client.id !== id) {
    throw new ClientConfigError(`${file}: "id" is "${client.id}" but the folder is "${id}"`);
  }
  return client;
}

export function isEnabled(client: Client, flag: FeatureFlag): boolean {
  return client.features[flag];
}
