import {
  flushPurge,
  PURGE_MAX_WAIT_MS,
  PURGE_QUIET_MS,
  purgeTiming,
  queuePurge,
  RETRY_MS,
  URLS_PER_CALL,
} from "../cloudflare-purge";

const logger = { warn: jest.fn() } as never;
const env = {
  CF_ZONE_ID: "zone123",
  CF_PURGE_TOKEN: "tok",
  STOREFRONT_URL: "https://shop.example",
};
const urls = (n: number, prefix = "p") =>
  Array.from({ length: n }, (_, i) => `https://shop.example/${prefix}${i}`);

function cloudflare() {
  const bodies: Record<string, string[]>[] = [];
  const fetchFn = jest.fn(async (_url: string, init: RequestInit) => {
    bodies.push(JSON.parse(init.body as string));
    return new Response('{"success":true}', { status: 200 });
  });
  return { fetchFn, bodies };
}

describe("Cloudflare purge (#23)", () => {
  afterEach(async () => {
    await flushPurge({}); // empty the queue between tests
    jest.useRealTimers();
  });

  it("waits 3 s of quiet, 20 s at most, unless a test changes it", () => {
    expect([purgeTiming.quietMs, PURGE_QUIET_MS, PURGE_MAX_WAIT_MS]).toEqual([3000, 3000, 20_000]);
  });

  it("does nothing without CF_ZONE_ID and CF_PURGE_TOKEN", async () => {
    const { fetchFn } = cloudflare();
    queuePurge(logger, { urls: urls(3), everything: true }, {});
    expect(await flushPurge(env, fetchFn as never)).toBe(0);
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it("purges the queued URLs once each, in one call to the zone with the token", async () => {
    const { fetchFn, bodies } = cloudflare();
    queuePurge(logger, { urls: ["https://shop.example/a", "https://shop.example/bn/a"] }, env);
    queuePurge(logger, { urls: ["https://shop.example/a"] }, env);
    expect(await flushPurge(env, fetchFn as never)).toBe(1);
    const [url, init] = fetchFn.mock.calls[0]!;
    expect(url).toBe("https://api.cloudflare.com/client/v4/zones/zone123/purge_cache");
    expect((init.headers as Record<string, string>).authorization).toBe("Bearer tok");
    expect(bodies).toEqual([{ files: ["https://shop.example/a", "https://shop.example/bn/a"] }]);
  });

  it(`sends at most ${URLS_PER_CALL} URLs per call`, async () => {
    const { fetchFn, bodies } = cloudflare();
    queuePurge(logger, { urls: urls(250) }, env);
    expect(await flushPurge(env, fetchFn as never)).toBe(3);
    expect(bodies.map((b) => b.files!.length)).toEqual([100, 100, 50]);
  });

  it("purges the storefront host in one call when a burst needs more than 5 URL calls", async () => {
    const { fetchFn, bodies } = cloudflare();
    // 500 products in EN and /bn: 1,000 URLs.
    for (let i = 0; i < 5; i++) queuePurge(logger, { urls: urls(200, `b${i}-`) }, env);
    expect(await flushPurge(env, fetchFn as never)).toBe(1);
    expect(bodies).toEqual([{ hosts: ["shop.example"] }]);
  });

  it("purges the host for a settings change (header and footer on every page)", async () => {
    const { fetchFn, bodies } = cloudflare();
    queuePurge(logger, { urls: [], everything: true }, env);
    expect(await flushPurge(env, fetchFn as never)).toBe(1);
    expect(bodies).toEqual([{ hosts: ["shop.example"] }]);
  });

  it("sends on its own once the burst is quiet", async () => {
    jest.useFakeTimers();
    const calls: number[] = [];
    const real = global.fetch;
    const fetchSpy = jest.fn(async () => {
      calls.push(Date.now());
      return new Response("{}", { status: 200 });
    });
    global.fetch = fetchSpy as never;
    const saved = { ...process.env };
    Object.assign(process.env, env);
    try {
      queuePurge(logger, { urls: urls(2) });
      await jest.advanceTimersByTimeAsync(PURGE_QUIET_MS - 1);
      queuePurge(logger, { urls: urls(2, "q") });
      await jest.advanceTimersByTimeAsync(PURGE_QUIET_MS - 1);
      expect(fetchSpy).not.toHaveBeenCalled();
      await jest.advanceTimersByTimeAsync(1);
      expect(fetchSpy).toHaveBeenCalledTimes(1);
    } finally {
      global.fetch = real;
      process.env = saved;
    }
  });

  describe("a failed purge", () => {
    const warn = jest.fn();
    const purge = async (fetchFn: jest.Mock) => {
      jest.useFakeTimers();
      warn.mockClear();
      queuePurge({ warn } as never, { urls: urls(1) }, env);
      const done = flushPurge(env, fetchFn as never);
      await jest.advanceTimersByTimeAsync(RETRY_MS - 1);
      const before = fetchFn.mock.calls.length;
      await jest.advanceTimersByTimeAsync(1);
      expect(await done).toBe(1);
      return { before, after: fetchFn.mock.calls.length };
    };

    it("is sent once more after a short wait, and says nothing when that works", async () => {
      const fetchFn = jest
        .fn()
        .mockResolvedValueOnce(new Response("{}", { status: 429 }))
        .mockResolvedValue(new Response("{}", { status: 200 }));
      expect(await purge(fetchFn)).toEqual({ before: 1, after: 2 });
      expect(fetchFn.mock.calls[1]![1].body).toBe(fetchFn.mock.calls[0]![1].body);
      expect(warn).not.toHaveBeenCalled();
    });

    it("never throws and is logged when Cloudflare is down or refuses twice", async () => {
      const down = jest.fn().mockRejectedValue(new TypeError("down"));
      expect(await purge(down)).toEqual({ before: 1, after: 2 });
      expect(warn.mock.calls).toEqual([["[purge] failed: TypeError (tried twice)"]]);
      const refused = jest.fn(async () => new Response("{}", { status: 403 }));
      expect(await purge(refused as never)).toEqual({ before: 1, after: 2 });
      expect(warn.mock.calls).toEqual([["[purge] Cloudflare answered 403 (tried twice)"]]);
    });
  });
});
