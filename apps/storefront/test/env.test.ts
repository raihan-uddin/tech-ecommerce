import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe("serverEnv", () => {
  it("treats empty values as unset (Compose passes unset variables as empty strings)", async () => {
    vi.stubEnv("MEILISEARCH_HOST", "http://meilisearch:7700");
    vi.stubEnv("MEILISEARCH_SEARCH_KEY", "");
    vi.stubEnv("MEDUSA_PUBLISHABLE_KEY", "");
    vi.stubEnv("REVALIDATE_SECRET", "");
    const { serverEnv } = await import("../src/lib/env.ts");
    const env = serverEnv();
    expect(env.MEILISEARCH_HOST).toBe("http://meilisearch:7700");
    expect(env.MEILISEARCH_SEARCH_KEY).toBeUndefined();
    expect(env.MEDUSA_PUBLISHABLE_KEY).toBeUndefined();
  });

  it("reads the search key under the name the production stack passes", async () => {
    vi.stubEnv("MEILISEARCH_SEARCH_KEY", "search-only-key");
    const { serverEnv } = await import("../src/lib/env.ts");
    expect(serverEnv().MEILISEARCH_SEARCH_KEY).toBe("search-only-key");
  });
});
