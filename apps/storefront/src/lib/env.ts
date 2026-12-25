import "server-only";
import { z } from "zod";

// Server-only environment, validated on first use (builds without a backend must still pass).
const schema = z.object({
  MEDUSA_BACKEND_URL: z.url().default("http://localhost:9000"),
  MEDUSA_PUBLISHABLE_KEY: z.string().min(1).optional(),
  REVALIDATE_SECRET: z.string().min(32).optional(),
  // The CMS container's own secret (issue 586). A bad one is refused by cmsSecret(), not here: it
  // must not stop the shop.
  CMS_REVALIDATE_SECRET: z.string().optional(),
  // Meilisearch (modules-and-apis §2.1): search-only key limited to index `products`, server
  // side only. Unset = search and listings use the Medusa Store API fallback.
  MEILISEARCH_HOST: z.url().optional(),
  MEILISEARCH_SEARCH_KEY: z.string().min(1).optional(),
  // Same name and default as the backend indexer; only local demos that share one Meilisearch
  // set it (tools/local-demo).
  // "Continue with Google" (#920): "on" when the backend has Google keys (compose derives it).
  GOOGLE_SIGN_IN: z.literal("on").optional(),
  MEILISEARCH_INDEX: z
    .string()
    .regex(/^[A-Za-z0-9_-]+$/)
    .default("products"),
});

export type ServerEnv = z.output<typeof schema>;

let cached: ServerEnv | undefined;

export function serverEnv(): ServerEnv {
  if (!cached) {
    // Compose passes variables that are not set in the env file as "": the same as unset.
    const result = schema.safeParse(
      Object.fromEntries(Object.entries(process.env).filter(([, value]) => value !== "")),
    );
    if (!result.success) {
      throw new Error(`Invalid storefront environment:\n${z.prettifyError(result.error)}`);
    }
    cached = result.data;
  }
  return cached;
}
