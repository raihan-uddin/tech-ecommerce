import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { ClientConfigError, defaultClientsDir } from "./index.ts";

/** Where one client's catalogue import config is read from (clients/<id>/import/). */
export type ImportSource = {
  /** Repo root: the paths inside import.json (`outDir`, `report`, `research` …) are relative to it. */
  root: string;
  /**
   * The folder with the catalogue config: categories, category map and rules, brands, attribute
   * fixes, category facets, photo sources and the shared overrides.csv. The client's own folder,
   * or the folder of the client named by `catalogueFrom`.
   */
  dir: string;
  /** The client's own import folder: its import.json and its own optional overrides.csv. */
  ownDir: string;
  /** import.json, with the client's own keys laid over the shared catalogue's. */
  config: Record<string, unknown>;
};

function readImportJson(dir: string): Record<string, unknown> {
  const file = join(dir, "import.json");
  if (!existsSync(file)) throw new ClientConfigError(`${file} not found`);
  try {
    return JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
  } catch (err) {
    throw new ClientConfigError(`${file} is not valid JSON: ${(err as Error).message}`);
  }
}

/**
 * Resolve a client's import config. A client that sells another client's catalogue names it in
 * its import.json (`"catalogueFrom": "<client id>"`): the catalogue config is then read from
 * that client's folder, and only the keys the client sets itself (at least `outDir` and
 * `report`, so the two outputs never mix) differ. One level only: the named client must own
 * its catalogue.
 */
export function resolveImport(
  id = process.env.CLIENT,
  clientsDir = defaultClientsDir,
): ImportSource {
  if (!id) throw new ClientConfigError("CLIENT is not set");
  const root = resolve(clientsDir, "..");
  const ownDir = join(clientsDir, id, "import");
  const { catalogueFrom, ...own } = readImportJson(ownDir);
  if (catalogueFrom === undefined) return { root, dir: ownDir, ownDir, config: own };

  const where = join(ownDir, "import.json");
  if (
    typeof catalogueFrom !== "string" ||
    !/^[a-z0-9-]+$/.test(catalogueFrom) ||
    catalogueFrom === id
  )
    throw new ClientConfigError(`${where}: "catalogueFrom" must be another client's id`);
  for (const key of ["outDir", "report"]) {
    if (typeof own[key] !== "string")
      throw new ClientConfigError(`${where}: "${key}" is required with "catalogueFrom"`);
  }
  const dir = join(clientsDir, catalogueFrom, "import");
  const shared = readImportJson(dir);
  if (shared.catalogueFrom !== undefined)
    throw new ClientConfigError(
      `${where}: "${catalogueFrom}" takes its catalogue from another client; name that one`,
    );
  return { root, dir, ownDir, config: { ...shared, ...own } };
}
