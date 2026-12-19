import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { filterPageSchema } from "./content.ts";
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

/** One colour palette a client may pick in admin: a designed Figma mode (clients/<id>/theme.json). */
export type Palette = { id: string; label: string; figmaMode: string };

const themeFileSchema = z.object({
  themes: z
    .array(z.object({ id: z.string().min(1), label: z.string().min(1), figmaMode: z.string() }))
    .min(1),
});

/** The curated palettes of a client, in file order. */
export function loadPalettes(id = process.env.CLIENT, dir = defaultClientsDir): Palette[] {
  const file = join(dir, loadClient(id, dir).id, "theme.json");
  const result = themeFileSchema.safeParse(JSON.parse(readFileSync(file, "utf8")));
  if (!result.success) {
    throw new ClientConfigError(`Invalid ${file}:\n${z.prettifyError(result.error)}`);
  }
  return result.data.themes.map(({ id, label, figmaMode }) => ({ id, label, figmaMode }));
}

/** A starting filter landing page (clients/<id>/filter-pages.json): handles and the intro. */
export type ClientFilterPage = {
  category: string;
  brand: string;
  intro: { en: string; bn: string };
};

const handle = z.string().regex(/^[a-z0-9][a-z0-9-]{0,79}$/, "must be a handle");
// The content schema leaves the intro optional so an admin patch can omit it. The starting
// file always has one, in both languages.
const filterPagesFileSchema = z
  .array(
    z.strictObject({
      category: handle,
      brand: handle,
      intro: filterPageSchema.shape.intro.unwrap(),
    }),
  )
  .refine((list) => new Set(list.map((p) => `${p.category}/${p.brand}`)).size === list.length, {
    message: "a category and brand pair is listed twice",
  });

/**
 * The client's starting filter landing pages, or [] when the client has no `filter-pages.json`.
 * The catalogue import creates each pair once (issue 859); after that the list is kept in admin
 * (Categories, "Filter pages for Google"), so the file is not read by the shop.
 */
export function loadFilterPages(
  id = process.env.CLIENT,
  dir = defaultClientsDir,
): ClientFilterPage[] {
  const file = join(dir, loadClient(id, dir).id, "filter-pages.json");
  if (!existsSync(file)) return [];
  const result = filterPagesFileSchema.safeParse(JSON.parse(readFileSync(file, "utf8")));
  if (!result.success) {
    throw new ClientConfigError(`Invalid ${file}:\n${z.prettifyError(result.error)}`);
  }
  return result.data;
}

export function isEnabled(client: Client, flag: FeatureFlag): boolean {
  return client.features[flag];
}
