import { inspect } from "node:util";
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
const backendFetch = vi.hoisted(() => vi.fn());
vi.mock("../src/lib/medusa.ts", () => ({ medusa: () => ({ client: { fetch: backendFetch } }) }));
vi.mock("../src/lib/theme-preview.ts", () => ({
  currentTheme: async () => ({ flags: {} }),
  previewTokenHeaders: async () => preview.headers,
}));
const preview = vi.hoisted(() => ({ headers: {} as Record<string, string> }));

describe("shared ready-made package read", () => {
  it("is cached for at most a minute and revalidated with the listing tag", async () => {
    await import("../src/lib/builder/server.ts");
    expect(captured.options?.revalidate).toBeLessThanOrEqual(60);
    expect(captured.options?.tags).toEqual(expect.arrayContaining(["listing", "builder"]));
  });
});

describe("the hub's ready-made packages (issue 1582)", () => {
  it("are priced with one backend call per render, not one per package", async () => {
    backendFetch.mockReset();
    const result = { status: "ok" };
    backendFetch.mockResolvedValue({ results: [result, result, result] });
    preview.headers = {};
    const { readyPackagesPriced } = await import("../src/lib/builder/server.ts");
    const { READY_PACKAGES } = await import("../src/lib/builder/packages.ts");
    const priced = await readyPackagesPriced();
    expect(backendFetch).toHaveBeenCalledTimes(1);
    const [path, init] = backendFetch.mock.calls[0]!;
    expect(path).toBe("/store/builder/cctv/quick-quotes");
    expect(init.body.requests).toEqual(
      READY_PACKAGES.map((p) => ({ place: p.answers.place, ...p.answers.cameras })),
    );
    expect(priced).toEqual(READY_PACKAGES.map(() => result));
  });

  it("are all unpriced when the backend does not answer", async () => {
    backendFetch.mockReset();
    backendFetch.mockRejectedValue(new TypeError("fetch failed"));
    const { readyPackagesPriced } = await import("../src/lib/builder/server.ts");
    const { READY_PACKAGES } = await import("../src/lib/builder/packages.ts");
    expect(await readyPackagesPriced()).toEqual(READY_PACKAGES.map(() => null));
  });
});

describe("ready-made packages in an admin's draft preview (issue 1423)", () => {
  it("are asked with the preview token and never from the shared cache", async () => {
    backendFetch.mockReset();
    backendFetch.mockResolvedValue(null);
    preview.headers = { "x-theme-preview-token": "t.k" };
    const { readyPackagesPriced } = await import("../src/lib/builder/server.ts");
    await readyPackagesPriced();
    expect(backendFetch).toHaveBeenCalled();
    for (const [, init] of backendFetch.mock.calls) {
      expect(init.headers).toEqual({ "x-theme-preview-token": "t.k" });
    }
  });
});

describe("a shared package that cannot be read (issue 1967)", () => {
  it("names the route in the error, never the code", async () => {
    const { sharedPackage } = await import("../src/lib/builder/server.ts");
    backendFetch.mockReset().mockRejectedValue(new TypeError("fetch failed"));
    const error = (await sharedPackage("Share-Code_1").catch((err: unknown) => err)) as Error;
    expect(error.message).toBe("Medusa /store/builder/cctv/share/…: fetch failed");
    expect(inspect(error)).not.toContain("Share-Code_1");
  });
});
