import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sign } from "../src/lib/revalidate.ts";

// The CMS container's signal to the shop (issue 586): when it is sent, how often, and what happens
// when it fails. cms-local-api.test.ts runs the same against real Postgres transactions.

const SECRET = "c".repeat(32);
const warn = vi.fn();
const payload = { logger: { warn } } as never;
const saved = async () => true;
const MINUTE = 60_000;

describe("signalShop", () => {
  let sent: { at: number; url: string; tags: string[]; headers: Record<string, string> }[] = [];
  let answer: () => Response = () => new Response("{}");
  let start = 0;
  let signalShop: typeof import("../src/payload/shop-signal.ts").signalShop;
  const seconds = () => sent.map((s) => s.at);

  beforeEach(async () => {
    vi.useFakeTimers();
    start = Date.now();
    sent = [];
    answer = () => new Response("{}");
    warn.mockClear();
    vi.stubEnv("STOREFRONT_INTERNAL_URL", "http://caddy:8081");
    vi.stubEnv("CMS_REVALIDATE_SECRET", SECRET);
    vi.stubEnv("REVALIDATE_SECRET", "");
    vi.stubGlobal("fetch", async (url: URL, init: RequestInit) => {
      const headers = init.headers as Record<string, string>;
      const body = String(init.body);
      expect(headers["x-revalidate-signature"]).toBe(
        sign(SECRET, headers["x-revalidate-timestamp"]!, body),
      );
      const at = Math.round((Date.now() - start) / 1000);
      sent.push({ at, url: String(url), headers, ...JSON.parse(body) });
      return answer();
    });
    vi.resetModules(); // the sender keeps its state in the module
    ({ signalShop } = await import("../src/payload/shop-signal.ts"));
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("is sent at once when the save can be read, to the internal address", async () => {
    void signalShop(payload, "cms:posts", saved);
    await vi.advanceTimersByTimeAsync(0);
    expect(sent).toMatchObject([
      { at: 0, url: "http://caddy:8081/api/revalidate", tags: ["cms:posts"] },
    ]);
  });

  it("waits for a slow save, and is not sent for one that never appears", async () => {
    let committed = false;
    void signalShop(payload, "cms:posts", async () => committed);
    void signalShop(payload, "cms:pages", async () => false);
    void signalShop(payload, "cms:menus", () => Promise.reject(new Error("database away")));
    await vi.advanceTimersByTimeAsync(9500);
    expect(sent).toEqual([]);
    committed = true;
    await vi.advanceTimersByTimeAsync(10 * MINUTE);
    expect(sent).toMatchObject([{ at: 10, tags: ["cms:posts"] }]);
  });

  it("20 saves in a minute: one signal every 20 s at most, and the last save arrives", async () => {
    for (let i = 0; i < 20; i++) {
      void signalShop(payload, i === 19 ? "cms:pages" : "cms:posts", saved);
      await vi.advanceTimersByTimeAsync(3000);
    }
    await vi.advanceTimersByTimeAsync(10 * MINUTE);
    expect(seconds()).toEqual([0, 20, 40, 60]);
    expect(sent.at(-1)!.tags).toEqual(["cms:posts", "cms:pages"]);
  });

  it("keeps the tags after a failure and tries again after 5, 30, 60, then every 120 s", async () => {
    answer = () => new Response("", { status: 429 });
    void signalShop(payload, "cms:posts", saved);
    await vi.advanceTimersByTimeAsync(20_000);
    void signalShop(payload, "cms:menus", saved); // goes with the next try
    await vi.advanceTimersByTimeAsync(20 * MINUTE);
    expect(seconds()).toEqual([0, 5, 35, 95, 215, 335, 455, 575, 695]);
    expect(sent[1]!.tags).toEqual(["cms:posts"]);
    expect(sent[2]!.tags.sort()).toEqual(["cms:menus", "cms:posts"]);
    expect(warn.mock.calls.flat()).toEqual([
      "[shop signal] answered 429, trying again",
      "[shop signal] gave up on cms:posts: answered 429",
      "[shop signal] gave up on cms:menus: answered 429",
    ]);

    // Given up, not stuck: the next change is sent.
    answer = () => new Response("{}");
    void signalShop(payload, "cms:pages", saved);
    await vi.advanceTimersByTimeAsync(2 * MINUTE);
    expect(sent.at(-1)!.tags).toEqual(["cms:pages"]);
  });

  it("a shop that comes back gets the signal once", async () => {
    answer = () => {
      throw new TypeError("fetch failed");
    };
    void signalShop(payload, "cms:posts", saved);
    await vi.advanceTimersByTimeAsync(4000);
    answer = () => new Response("{}");
    await vi.advanceTimersByTimeAsync(20 * MINUTE);
    expect(seconds()).toEqual([0, 5]);
  });

  it("is off without the address or its own secret: the backend's secret is never used", async () => {
    const off = { STOREFRONT_INTERNAL_URL: "", CMS_REVALIDATE_SECRET: "" };
    for (const [name, value] of Object.entries(off)) {
      vi.stubEnv("STOREFRONT_INTERNAL_URL", "http://caddy:8081");
      vi.stubEnv("CMS_REVALIDATE_SECRET", SECRET);
      vi.stubEnv("REVALIDATE_SECRET", "r".repeat(32));
      vi.stubEnv(name, value);
      void signalShop(payload, "cms:posts", saved);
    }
    await vi.advanceTimersByTimeAsync(MINUTE);
    expect(sent).toEqual([]);
  });
});
