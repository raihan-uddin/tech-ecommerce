import "server-only";
import { z } from "zod";

// Server-only environment, validated on first use (builds without a backend must still pass).
const schema = z.object({
  MEDUSA_BACKEND_URL: z.url().default("http://localhost:9000"),
  MEDUSA_PUBLISHABLE_KEY: z.string().min(1).optional(),
  REVALIDATE_SECRET: z.string().min(32).optional(),
});

export type ServerEnv = z.output<typeof schema>;

let cached: ServerEnv | undefined;

export function serverEnv(): ServerEnv {
  if (!cached) {
    const result = schema.safeParse(process.env);
    if (!result.success) {
      throw new Error(`Invalid storefront environment:\n${z.prettifyError(result.error)}`);
    }
    cached = result.data;
  }
  return cached;
}
