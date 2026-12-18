import { beforeEach, describe, expect, it, vi } from "vitest";

// Icon responses (issue 1423, security review M1): drawn once per (icon, mark), served with
// browser and edge caching and an ETag; the query string never causes another drawing.

const state = vi.hoisted(() => ({
  draws: 0,
  mark: undefined as { src: string; width: number; height: number } | undefined,
  palette: "default",
  colors: [] as string[],
  cache: new Map<string, unknown>(),
}));
vi.mock("server-only", () => ({}));
vi.mock("next/og", () => ({
  ImageResponse: class {
    constructor() {
      state.draws++;
    }
    async arrayBuffer() {
      return new TextEncoder().encode(`png-${state.draws}`).buffer;
    }
  },
}));
// The data cache: one entry per key and arguments, like Next's.
vi.mock("next/cache", () => ({
  unstable_cache:
    (fn: (...args: unknown[]) => Promise<unknown>, key: string[]) =>
    async (...args: unknown[]) => {
      const k = JSON.stringify([key, args]);
      if (!state.cache.has(k)) state.cache.set(k, await fn(...args));
      return state.cache.get(k);
    },
}));
vi.mock("../src/lib/theme-icons.ts", () => ({
  publishedMark: async () => state.mark,
  publishedPalette: async () => state.palette,
  cachedMarkImageSrc: async () => "data:image/png;base64,AAAA",
}));
vi.mock("../src/lib/brand-image.ts", () => ({
  themeColor: (name: string, _appearance: string, palette: string) => {
    state.colors.push(`${palette}:${name}`);
    return "token";
  },
}));

const { GET } = await import("../src/app/brand-icon/[file]/route.tsx");
const get = (file: string, query = "", headers: Record<string, string> = {}) =>
  GET(new Request(`http://shop.test/brand-icon/${file}${query}`, { headers }), {
    params: Promise.resolve({ file }),
  });

describe("icon responses", () => {
  beforeEach(() => {
    state.draws = 0;
    state.mark = undefined;
    state.palette = "default";
    state.colors = [];
    state.cache.clear();
  });

  it("cacheable by browsers and the edge (never max-age=0), PNG with an ETag", async () => {
    const res = await get("512.png");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/png");
    const cc = res.headers.get("cache-control")!;
    expect(cc).not.toMatch(/max-age=0\b/);
    expect(cc).toContain("public");
    expect(cc).toContain("s-maxage=86400");
    expect(res.headers.get("etag")).toMatch(/^"[0-9a-f]{32}"$/);
  });

  it("different ?v= values (or any query) draw once", async () => {
    const a = await get("192.png", "?v=aaaa");
    const b = await get("192.png", "?v=bbbb");
    const c = await get("192.png", "?x=1&v=zz");
    expect(state.draws).toBe(1);
    expect(await b.text()).toBe(await a.text());
    expect(c.headers.get("etag")).toBe(a.headers.get("etag"));
  });

  it("If-None-Match with the ETag: 304, no body, nothing drawn again", async () => {
    const etag = (await get("maskable-512.png")).headers.get("etag")!;
    const again = await get("maskable-512.png", "", { "if-none-match": etag });
    expect(again.status).toBe(304);
    expect(await again.text()).toBe("");
    expect(state.draws).toBe(1);
  });

  it("a new mark draws again; each icon size is its own drawing; unknown files are 404", async () => {
    await get("512.png");
    state.mark = { src: "https://media.shop.test/m.png", width: 512, height: 512 };
    await get("512.png");
    await get("512.png", "?v=other");
    expect(state.draws).toBe(2);
    await get("192.png");
    expect(state.draws).toBe(3);
    expect((await get("1024.png")).status).toBe(404);
    expect(state.draws).toBe(3);
  });

  it("issue 1448: drawn in the published palette's colours; a new palette draws again", async () => {
    await get("maskable-512.png");
    expect(state.colors).toEqual(["default:brand-primary", "default:surface-card"]);
    state.palette = "other";
    state.colors = [];
    await get("maskable-512.png");
    expect(state.draws).toBe(2);
    expect(state.colors).toEqual(["other:brand-primary", "other:surface-card"]);
  });
});
