import { pathToRegexp } from "next/dist/compiled/path-to-regexp";
import { NextRequest, NextResponse } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";

// next-intl's middleware does not load under plain Node ESM; the paths tested here never reach it.
vi.mock("next-intl/middleware", () => ({ default: () => () => NextResponse.next() }));
const { default: proxy, config } = await import("../src/proxy.ts");

// The CMS container (PAYLOAD_ADMIN=on) answers /cms* only and runs Payload's own server actions
// only (security review of #1308). The proxy must see every /cms path, dotted ones included:
// Next's default matcher skips paths with a dot, which would let a shop action posted to
// /cms/x.y run without the check.

const matches = (path: string) => config.matcher.some((m) => pathToRegexp(m).test(path));

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("proxy and the CMS container", () => {
  it("runs for every /cms path, with or without a dot", () => {
    for (const path of ["/cms", "/cms/login", "/cms/a.b", "/cms/collections/media/x.jpg"])
      expect([path, matches(path)]).toEqual([path, true]);
  });

  it("answers 404 to a shop server action posted to /cms/a.b in the CMS container", async () => {
    vi.stubEnv("PAYLOAD_ADMIN", "on");
    const res = await proxy(
      new NextRequest("https://admin.example.test/cms/a.b", {
        method: "POST",
        headers: { "next-action": "60b35a467f06f488d7c50a0794c21e5cd64a3e6db6" },
      }),
    );
    expect(res.status).toBe(404);
  });

  it("answers 404 to a shop page in the CMS container, and lets /cms through", async () => {
    vi.stubEnv("PAYLOAD_ADMIN", "on");
    const get = (path: string) => proxy(new NextRequest(`https://admin.example.test${path}`));
    expect((await get("/cctv-camera")).status).toBe(404);
    expect((await get("/cms/login")).status).not.toBe(404);
  });

  it("answers a file over the limit with a sentence, in the CMS container only", async () => {
    const post = (bytes: number, cookie = "") =>
      proxy(
        new NextRequest("https://admin.example.test/cms/api/media", {
          method: "POST",
          headers: { "content-length": String(bytes), cookie },
        }),
      );
    vi.stubEnv("PAYLOAD_ADMIN", "on");
    const res = await post(31_000_000);
    expect(res.status).toBe(413);
    expect((await res.json()).errors[0].message).toMatch(/^The file is too large: at most 30 MB\./);
    const bangla = await (await post(31_000_000, "cms-lng=bn-BD")).json();
    expect(bangla.errors[0].message).toMatch(/^ফাইলটি বেশি বড়: সর্বোচ্চ 30 MB।/);
    expect((await post(30_000_500)).status).not.toBe(413);
  });
});
