import { describe, expect, it, vi } from "vitest";

// Ready-made packages (issue 563): the hub's prices are shared for 60 s and re-read when a price
// or stock changes. The backend revalidates the `listing` tag for every price or stock change
// (apps/backend storefront-revalidate), so the shared read must carry that tag.

const captured: { key?: string[]; options?: { revalidate?: number; tags?: string[] } } = {};
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({
  unstable_cache: (
    fn: unknown,
    key: string[],
    options: { revalidate?: number; tags?: string[] },
  ) => {
    captured.key = key;
    captured.options = options;
    return fn;
  },
}));
vi.mock("../src/lib/backend-headers.ts", () => ({ backendClientHeaders: async () => ({}) }));
vi.mock("../src/lib/data/settings.ts", () => ({ getStorefrontSettings: async () => null }));
vi.mock("../src/lib/medusa.ts", () => ({ medusa: () => ({ client: { fetch: vi.fn() } }) }));
vi.mock("../src/lib/theme.ts", () => ({ siteTheme: () => ({ flags: {} }) }));

describe("shared ready-made package read", () => {
  it("is cached for at most a minute and revalidated with the listing tag", async () => {
    await import("../src/lib/builder/server.ts");
    expect(captured.options?.revalidate).toBeLessThanOrEqual(60);
    expect(captured.options?.tags).toEqual(expect.arrayContaining(["listing", "builder"]));
  });
});
