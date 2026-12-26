import {
  flushPurge,
  MAX_URL_CALLS,
  PURGE_MAX_WAIT_MS,
  PURGE_QUIET_MS,
  purgeTiming,
  queuePurge,
  RETRY_429_MS,
  RETRY_MAX_MS,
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
  // Each test begins an hour after the last one: no burst goes on from test to test.
  let clock = Date.now();
  beforeEach(() => {
    clock += 3_600_000;
    jest.useFakeTimers({ now: clock });
  });
  afterEach(async () => {
    await flushPurge({}); // empty the queue between tests
    jest.useRealTimers();
  });

  it("waits 3 s of quiet, 20 s at most, unless a test changes it", () => {
    expect(purgeTiming).toEqual({ quietMs: 3000, maxWaitMs: 20_000 });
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
    expect(await flushPurge(env, fetchFn as never)).toBe(MAX_URL_CALLS);
    expect(bodies.map((b) => b.files!.length)).toEqual([100, 100, 50]);
  });

  it("purges the storefront host in one call when a burst needs too many URL calls", async () => {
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
    const real = global.fetch;
    const fetchSpy = jest.fn(async () => new Response("{}", { status: 200 }));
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

  // Issue 1823. The clock is the test's own, so the speed of the machine does not matter.
  describe("a burst that takes longer than the quiet time", () => {
    /** Announces products (EN and /bn) `gapMs` apart; returns when each call went out and what for. */
    async function announce(count: number, gapMs: number, perStep = 1) {
      const sent: { at: number; files?: string[]; hosts?: string[] }[] = [];
      const announced: { at: number; url: string }[] = [];
      const real = global.fetch;
      const saved = { ...process.env };
      Object.assign(process.env, env);
      global.fetch = (async (_url: string, init: RequestInit) => {
        sent.push({ at: Date.now(), ...JSON.parse(init.body as string) });
        return new Response("{}", { status: 200 });
      }) as never;
      try {
        for (let i = 0; i < count; i += perStep) {
          const step = Array.from({ length: perStep }, (_, k) => i + k).flatMap((n) => [
            `https://shop.example/p${n}`,
            `https://shop.example/bn/p${n}`,
          ]);
          announced.push(...step.map((url) => ({ at: Date.now(), url })));
          queuePurge(logger, { urls: step });
          await jest.advanceTimersByTimeAsync(gapMs);
        }
        await jest.advanceTimersByTimeAsync(PURGE_MAX_WAIT_MS);
      } finally {
        global.fetch = real;
        process.env = saved;
      }
      return { sent, announced };
    }

    it.each([
      ["fast: all within a second", 1, 1],
      ["one by one, never quiet", 1, 240],
      ["gaps just longer than the quiet time", 20, PURGE_QUIET_MS + 500],
      ["gaps of 10 s", 50, 10_000],
      ["gaps as long as the longest wait", 100, PURGE_MAX_WAIT_MS],
    ])(
      "500 products, %s: sends 20 s apart, each change within the longest wait",
      async (_, step, gap) => {
        const { sent, announced } = await announce(500, gap, step);
        expect(announced).toHaveLength(1000);
        const times = [...new Set(sent.map((x) => x.at))];
        for (const [i, at] of times.entries()) {
          if (i) expect(at - times[i - 1]!).toBeGreaterThanOrEqual(PURGE_MAX_WAIT_MS);
          const calls = sent.filter((x) => x.at === at);
          expect(calls.length).toBeLessThanOrEqual(calls[0]!.hosts ? 1 : MAX_URL_CALLS);
        }
        // Only a burst that is there at once empties the whole shop; a slow one goes on by URL.
        expect(sent.some((x) => x.hosts)).toBe(gap === 1);
        for (const { at, url } of announced) {
          const hit = sent.find((s) => s.at >= at && (s.hosts || s.files!.includes(url)));
          expect(hit!.at - at).toBeLessThanOrEqual(PURGE_MAX_WAIT_MS);
        }
      },
    );

    it("one price change goes out after the quiet time; the next one waits for its turn", async () => {
      const { sent, announced } = await announce(2, PURGE_QUIET_MS + 1000);
      expect(sent.map((s) => s.at - announced[0]!.at)).toEqual([
        PURGE_QUIET_MS,
        PURGE_QUIET_MS + PURGE_MAX_WAIT_MS,
      ]);
      expect(sent.map((s) => s.files!.length)).toEqual([2, 2]);
    });
  });

  describe("a failed purge", () => {
    const warn = jest.fn();
    const purge = async (fetchFn: jest.Mock, waitMs = RETRY_MS) => {
      warn.mockClear();
      queuePurge({ warn } as never, { urls: urls(1) }, env);
      const done = flushPurge(env, fetchFn as never);
      await jest.advanceTimersByTimeAsync(waitMs - 1);
      const before = fetchFn.mock.calls.length;
      await jest.advanceTimersByTimeAsync(1);
      expect(await done).toBe(1);
      return { before, after: fetchFn.mock.calls.length };
    };

    it("is sent once more after a short wait, and says nothing when that works", async () => {
      const fetchFn = jest
        .fn()
        .mockResolvedValueOnce(new Response("{}", { status: 500 }))
        .mockResolvedValue(new Response("{}", { status: 200 }));
      expect(await purge(fetchFn)).toEqual({ before: 1, after: 2 });
      expect(fetchFn.mock.calls[1]![1].body).toBe(fetchFn.mock.calls[0]![1].body);
      expect(warn).not.toHaveBeenCalled();
    });

    it.each([
      ["as long as Cloudflare says", "30", 30_000],
      ["never longer than the limit", "3600", RETRY_MAX_MS],
      ["12 s when it does not say", null, RETRY_429_MS],
      ["12 s when it is not a number of seconds", "soon", RETRY_429_MS],
    ])("after a 429 waits %s", async (_, retryAfter, waitMs) => {
      const headers: Record<string, string> = retryAfter ? { "retry-after": retryAfter } : {};
      const fetchFn = jest
        .fn()
        .mockResolvedValueOnce(new Response("{}", { status: 429, headers }))
        .mockResolvedValue(new Response("{}", { status: 200 }));
      expect(await purge(fetchFn, waitMs)).toEqual({ before: 1, after: 2 });
      expect(warn).not.toHaveBeenCalled();
    });

    it("one refused call does not hold up the others of its batch", async () => {
      const done: number[] = [];
      const start = Date.now();
      let first = true;
      const fetchFn = jest.fn(async () => {
        const status = first ? 429 : 200;
        first = false;
        if (status === 200) done.push(Date.now() - start);
        return new Response("{}", { status });
      });
      queuePurge({ warn } as never, { urls: urls(250) }, env);
      const all = flushPurge(env, fetchFn as never);
      await jest.advanceTimersByTimeAsync(RETRY_429_MS);
      expect(await all).toBe(3);
      expect(done).toEqual([0, 0, RETRY_429_MS]);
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
