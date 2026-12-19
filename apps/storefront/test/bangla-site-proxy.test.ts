import { afterEach, describe, expect, it, vi } from "vitest";
import {
  banglaSiteFlag,
  banglaSiteLive,
  englishPath,
  forgetBanglaSite,
  isBanglaPath,
  mayBeBanglaOnly,
} from "../src/lib/bangla-site-proxy.ts";

// Bangla site switch at the proxy (issue 1435): /bn/… answers 302 to English while it is off.

describe("bangla site proxy helpers", () => {
  it("reads the published switch; absent or unreadable = on (today's behaviour)", () => {
    expect(banglaSiteFlag({ storefront: { theme: { flags: { bangla_site: false } } } })).toBe(
      false,
    );
    expect(banglaSiteFlag({ storefront: { theme: { flags: { bangla_site: true } } } })).toBe(true);
    expect(banglaSiteFlag({ storefront: { theme: { flags: {} } } })).toBe(true);
    expect(banglaSiteFlag({ storefront: { theme: null } })).toBe(true);
    expect(banglaSiteFlag(null)).toBe(true);
  });

  it("only /bn and /bn/… are Bangla paths; each maps to its English page", () => {
    expect(isBanglaPath("/bn")).toBe(true);
    expect(isBanglaPath("/bn/cctv-camera")).toBe(true);
    expect(isBanglaPath("/bnx")).toBe(false);
    expect(isBanglaPath("/brands")).toBe(false);
    expect(englishPath("/bn")).toBe("/");
    expect(englishPath("/bn/")).toBe("/");
    expect(englishPath("/bn/cctv-camera/dahua")).toBe("/cctv-camera/dahua");
  });

  it("only a guide article may be Bangla-only, so only it passes while off", () => {
    expect(mayBeBanglaOnly("/bn/guides/best-cctv-2026")).toBe(true);
    expect(mayBeBanglaOnly("/bn/guides")).toBe(false);
    expect(mayBeBanglaOnly("/bn/guides/page/2")).toBe(false);
    expect(mayBeBanglaOnly("/bn/cctv-camera")).toBe(false);
    expect(mayBeBanglaOnly("/guides/best-cctv-2026")).toBe(false);
  });
});

describe("banglaSiteLive", () => {
  afterEach(() => vi.unstubAllGlobals());

  const answer = (bangla_site: unknown) =>
    vi.fn(async () => Response.json({ storefront: { theme: { flags: { bangla_site } } } }));

  it("keeps the value a minute, and a publish (forget) loads it again", async () => {
    const off = answer(false);
    vi.stubGlobal("fetch", off);
    forgetBanglaSite();
    expect(await banglaSiteLive()).toBe(false);
    expect(await banglaSiteLive()).toBe(false);
    expect(off).toHaveBeenCalledTimes(1);
    const on = answer(true);
    vi.stubGlobal("fetch", on);
    forgetBanglaSite();
    expect(await banglaSiteLive()).toBe(true);
    expect(on).toHaveBeenCalledTimes(1);
  });

  it("a backend that cannot answer keeps the last value", async () => {
    vi.stubGlobal("fetch", answer(false));
    forgetBanglaSite();
    expect(await banglaSiteLive()).toBe(false);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("down", { status: 503 })),
    );
    vi.spyOn(console, "error").mockImplementation(() => {});
    forgetBanglaSite();
    expect(await banglaSiteLive()).toBe(false);
  });
});
