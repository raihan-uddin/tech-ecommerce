import { NextRequest, NextResponse } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { forgetBanglaSite } from "../src/lib/bangla-site-proxy.ts";
import { site } from "../src/lib/site.ts";

// The Content-Security-Policy with Meta's hosts (issue 558): only in a shop with a pixel id saved,
// and the same for every visitor of that shop (ADR 0006).

vi.mock("next-intl/middleware", () => ({ default: () => () => NextResponse.next() }));
const { default: proxy } = await import("../src/proxy.ts");

const HOST = site.domains[0]!;
let pixel: string | null;
let up: boolean;

beforeEach(() => {
  up = true;
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      up
        ? Response.json({ storefront: { analytics: { meta_pixel_id: pixel } } })
        : new Response("down", { status: 503 }),
    ),
  );
  forgetBanglaSite();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const csp = async (path = "/cart", headers: Record<string, string> = {}, host = HOST) =>
  (
    await proxy(new NextRequest(`https://${host}${path}`, { headers: { host, ...headers } }))
  ).headers.get("content-security-policy");

describe("the proxy's policy for the Meta Pixel", () => {
  it("no pixel id, or not an id: next.config's policy stands", async () => {
    pixel = null;
    expect(await csp()).toBeNull();
    pixel = "not-an-id";
    forgetBanglaSite();
    expect(await csp()).toBeNull();
  });

  it("a pixel id: one policy for every visitor, whatever they answered, on every page", async () => {
    pixel = "123456789012345";
    const policy = await csp();
    expect(policy).toContain("https://connect.facebook.net");
    const visitors: Record<string, string>[] = [
      { cookie: "tn_consent=granted; _fbp=fb.1.1700000000000.1" },
      { cookie: "_medusa_jwt=x", "user-agent": "other" },
    ];
    for (const headers of visitors) {
      expect(await csp("/cart", headers)).toBe(policy);
    }
    expect(await csp("/checkout")).toBe(policy);
  });

  it("not on staging, not on the API; dropped when the id is removed; kept while the backend is down", async () => {
    pixel = "123456789012345";
    expect(await csp("/cart", {}, `staging.${HOST}`)).toBeNull();
    expect(await csp("/api/meta/events")).toBeNull();
    expect(await csp()).not.toBeNull();
    up = false;
    forgetBanglaSite();
    expect(await csp()).not.toBeNull();
    up = true;
    pixel = null;
    forgetBanglaSite();
    expect(await csp()).toBeNull();
  });
});
