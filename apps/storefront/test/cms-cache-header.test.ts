import { readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { pathToRegexp } from "next/dist/compiled/path-to-regexp";
import { describe, expect, it, vi } from "vitest";
import config from "../next.config.ts";
import { edgeCacheRules } from "../src/lib/query-route.ts";

// The CMS (/cms and everything below it) is never kept by a cache, signed in or not; the shop's
// pages keep their edge caching (issue 1741). Read from the real next.config.ts.

// next.config.ts needs CLIENT when it loads; without one, use the client vitest.config.ts chose.
vi.hoisted(() => {
  process.env.CLIENT ??= JSON.parse(process.env.TN_SITE!).id;
});

/** The Cache-Control next.config.ts gives a plain page request: the last matching rule wins. */
async function cacheControl(path: string): Promise<string | undefined> {
  const rules = (await config.headers!()).filter((r) => pathToRegexp(r.source).test(path));
  return rules.flatMap((r) => r.headers).findLast((h) => h.key === "Cache-Control")?.value;
}

describe("Cache-Control of the CMS and the shop (next.config.ts)", () => {
  it("the CMS admin and its API: private, no-store", async () => {
    for (const path of [
      "/cms",
      "/cms/login",
      "/cms/collections/posts",
      "/cms/collections/posts/1",
      "/cms/collections/posts/1/versions/2",
      "/cms/globals/menus",
      "/cms/api/users/me",
      "/cms/api/posts",
      "/cms/api/posts/1/preview-link",
      "/cms/api/media/file/photo.webp",
    ])
      expect([path, await cacheControl(path)]).toEqual([path, "private, no-store"]);
  });

  it("the shop's pages keep their own header", async () => {
    for (const [path, value] of [
      ["/cctv-camera", "public, s-maxage=60"],
      ["/bn/cctv-camera/ip-camera", "public, s-maxage=60"],
      ["/hikvision-ipc2102-4mp", "public, s-maxage=60"],
      ["/brand/dahua", "public, s-maxage=60"],
      // Handles that only start like the CMS path.
      ["/cmsx", "public, s-maxage=60"],
      ["/cms-camera/dome", "public, s-maxage=60"],
      ["/guides", "public, s-maxage=600"],
      ["/bn/guides/best-nvr-for-home", "public, s-maxage=600"],
      ["/brand/logo.svg", "public, max-age=86400, stale-while-revalidate=604800"],
      ["/", undefined],
      ["/cart", undefined],
    ] as const)
      expect([path, await cacheControl(path)]).toEqual([path, value]);
  });

  it("the catalogue rule matches no route outside the shop's pages", () => {
    const app = fileURLToPath(new URL("../src/app/", import.meta.url));
    const folders = (dir: string): string[] =>
      readdirSync(dir, { withFileTypes: true })
        .filter((e) => e.isDirectory() && !e.name.startsWith("["))
        .flatMap((e) => (e.name.startsWith("(") ? folders(`${dir}${e.name}/`) : [e.name]));
    const found = folders(app);
    expect(found).toEqual(expect.arrayContaining(["api", "cms", "feeds", "sitemaps"]));
    const rules = edgeCacheRules(["en", "bn"], "en").map((r) => pathToRegexp(r.source));
    for (const folder of found)
      for (const path of [`/${folder}`, `/${folder}/a`, `/${folder}/a/b`])
        expect([path, rules.some((r) => r.test(path))]).toEqual([path, false]);
  });
});
