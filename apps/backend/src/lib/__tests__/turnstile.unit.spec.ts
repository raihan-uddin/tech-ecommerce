import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";

const log = { error: jest.fn(), warn: jest.fn(), info: jest.fn() };
// Imports are hoisted above `log`: the logger is read when called, not when imported.
jest.mock("@medusajs/framework/logger", () => ({
  logger: {
    error: (m: string) => log.error(m),
    warn: (m: string) => log.warn(m),
    info: (m: string) => log.info(m),
  },
}));

import {
  noteTurnstileConfig,
  resetTurnstile,
  SITEVERIFY_URL,
  turnstileGuard,
  type TurnstileGuardOptions,
  verifyTurnstile,
} from "../turnstile";

const SHOP = "shop.example";
const answer = (body: object, status = 200) =>
  jest.fn(async () => new Response(JSON.stringify(body), { status }));
/** Cloudflare's answer for a good token solved on `hostname`. */
const good = (hostname = SHOP) => answer({ success: true, hostname });

const res = () => {
  const r = { statusCode: 200, json: jest.fn() } as unknown as MedusaResponse & {
    statusCode: number;
    json: jest.Mock;
  };
  (r as unknown as { status: (n: number) => unknown }).status = (n: number) => {
    r.statusCode = n;
    return r;
  };
  return r;
};

const req = (token?: string, ip = "203.0.113.7") =>
  ({
    ip,
    headers: token === undefined ? {} : { "x-turnstile-token": token },
  }) as unknown as MedusaRequest;

/** Runs a guard once: "next" when it let the request through, else the status code. */
async function run(fetchFn: jest.Mock, token?: string, opts: TurnstileGuardOptions = {}) {
  const r = res();
  const next = jest.fn();
  await turnstileGuard({ ...opts, fetchFn: fetchFn as never })(req(token), r, next);
  return next.mock.calls.length ? "next" : r.statusCode;
}

let n = 0;
const fresh = () => `token-${++n}`;
const down = () =>
  jest.fn(async () => {
    throw new TypeError("fetch failed");
  });

beforeEach(() => {
  process.env.STOREFRONT_URL = `https://${SHOP}`;
  resetTurnstile();
  jest.clearAllMocks();
});
afterEach(() => {
  delete process.env.TURNSTILE_SECRET_KEY;
  delete process.env.TURNSTILE_SITE_KEY;
  delete process.env.STOREFRONT_URL;
});

describe("verifyTurnstile (issue 34)", () => {
  it("posts secret, response and the shopper's IP as a form to siteverify", async () => {
    const fetchFn = good();
    expect((await verifyTurnstile("sec", "tok", "203.0.113.7", fetchFn as never)).result).toBe(
      "ok",
    );
    const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(SITEVERIFY_URL);
    expect(init.method).toBe("POST");
    expect(Object.fromEntries(init.body as URLSearchParams)).toEqual({
      secret: "sec",
      response: "tok",
      remoteip: "203.0.113.7",
    });
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it("does not send a private address (the storefront server's own)", async () => {
    const fetchFn = good();
    await verifyTurnstile("sec", "tok", "172.18.0.5", fetchFn as never);
    const body = (fetchFn.mock.calls[0] as unknown as [string, RequestInit])[1]
      .body as URLSearchParams;
    expect(body.has("remoteip")).toBe(false);
  });

  it("accepts the shop's host and its www. host only", async () => {
    for (const host of [SHOP, `www.${SHOP}`, "SHOP.example"]) {
      expect((await verifyTurnstile("s", "t", undefined, good(host) as never)).result).toBe("ok");
    }
    // Cloudflare's always-pass test keys answer example.com.
    for (const host of ["example.com", `evil.${SHOP}`, `${SHOP}.evil.test`]) {
      expect(await verifyTurnstile("s", "t", undefined, good(host) as never)).toEqual({
        result: "invalid",
        codes: ["wrong-hostname"],
      });
    }
    expect(
      (await verifyTurnstile("s", "t", undefined, answer({ success: true }) as never)).result,
    ).toBe("invalid");
  });

  it("is invalid when Cloudflare rejects the token", async () => {
    const fetchFn = answer({ success: false, "error-codes": ["invalid-input-response"] });
    expect(await verifyTurnstile("sec", "tok", undefined, fetchFn as never)).toEqual({
      result: "invalid",
      codes: ["invalid-input-response"],
    });
  });

  it("tells a rejected secret from Cloudflare's own error", async () => {
    for (const code of ["invalid-input-secret", "missing-input-secret"]) {
      const fetchFn = answer({ success: false, "error-codes": [code] });
      expect((await verifyTurnstile("s", "t", undefined, fetchFn as never)).result).toBe("secret");
    }
    const internal = answer({ success: false, "error-codes": ["internal-error"] });
    expect((await verifyTurnstile("s", "t", undefined, internal as never)).result).toBe("error");
  });

  it("is an error when siteverify answers 5xx, times out or cannot be reached", async () => {
    expect((await verifyTurnstile("s", "t", undefined, answer({}, 502) as never)).result).toBe(
      "error",
    );
    const timeout = jest.fn(async () => {
      throw new DOMException("timed out", "TimeoutError");
    });
    expect(await verifyTurnstile("s", "t", undefined, timeout as never)).toEqual({
      result: "error",
      codes: ["TimeoutError"],
    });
  });
});

describe("turnstileGuard (issue 34)", () => {
  it("is off without TURNSTILE_SECRET_KEY: no token needed, Cloudflare never asked", async () => {
    const fetchFn = answer({ success: false });
    expect(await run(fetchFn)).toBe("next");
    expect(fetchFn).not.toHaveBeenCalled();
  });

  describe("with a secret", () => {
    beforeEach(() => {
      process.env.TURNSTILE_SECRET_KEY = "sec";
    });

    it("refuses a request without a token (403 turnstile_failed)", async () => {
      const fetchFn = good();
      const r = res();
      const next = jest.fn();
      await turnstileGuard({ fetchFn: fetchFn as never })(req(), r, next);
      expect(r.statusCode).toBe(403);
      expect(r.json).toHaveBeenCalledWith(expect.objectContaining({ type: "turnstile_failed" }));
      expect(next).not.toHaveBeenCalled();
      expect(fetchFn).not.toHaveBeenCalled();
    });

    it("refuses an over-long token without asking Cloudflare", async () => {
      const fetchFn = good();
      expect(await run(fetchFn, "x".repeat(2049))).toBe(403);
      expect(fetchFn).not.toHaveBeenCalled();
    });

    it("lets a valid token through; refuses a rejected one or another host's (fail closed)", async () => {
      expect(await run(good(), fresh())).toBe("next");
      const bad = answer({ success: false, "error-codes": ["timeout-or-duplicate"] });
      expect(await run(bad, fresh())).toBe(403);
      expect(await run(good("example.com"), fresh())).toBe(403);
    });

    it("fails open with a warning when siteverify cannot be asked", async () => {
      expect(await run(down(), fresh())).toBe("next");
      expect(log.warn).toHaveBeenCalledWith(expect.stringContaining("Turnstile check skipped"));
      expect(log.error).not.toHaveBeenCalled();
    });

    it("fails open on a rejected secret, logging an ERROR at most once a minute", async () => {
      const secretBad = answer({ success: false, "error-codes": ["invalid-input-secret"] });
      jest.useFakeTimers({ now: 1_000_000 });
      try {
        expect(await run(secretBad, fresh())).toBe("next");
        expect(await run(secretBad, fresh())).toBe("next");
        expect(log.error).toHaveBeenCalledTimes(1);
        expect(log.error).toHaveBeenCalledWith(expect.stringContaining("TURNSTILE_SECRET_KEY"));
        jest.setSystemTime(1_000_000 + 61_000);
        await run(secretBad, fresh());
        expect(log.error).toHaveBeenCalledTimes(2);
      } finally {
        jest.useRealTimers();
      }
    });

    it("lets a token from Request a product be used once more on the stock alert only", async () => {
      const token = fresh();
      expect(await run(good(), token, { grantReuse: true })).toBe("next");
      // Cloudflare would now say "duplicate".
      const dup = answer({ success: false, "error-codes": ["timeout-or-duplicate"] });
      expect(await run(dup, token, { acceptReuse: true })).toBe("next");
      expect(dup).not.toHaveBeenCalled();
      // Only once.
      expect(await run(dup, token, { acceptReuse: true })).toBe(403);
    });

    it("grants no reuse on other routes, and other routes take none", async () => {
      const dup = answer({ success: false, "error-codes": ["timeout-or-duplicate"] });
      const a = fresh();
      expect(await run(good(), a)).toBe("next"); // a plain route grants nothing
      expect(await run(dup, a, { acceptReuse: true })).toBe(403);
      const b = fresh();
      expect(await run(good(), b, { grantReuse: true })).toBe("next");
      expect(await run(dup, b)).toBe(403); // a plain route always asks Cloudflare
    });

    it("grants no reuse for a token that only got through by failing open", async () => {
      const token = fresh();
      await run(down(), token, { grantReuse: true });
      const dup = answer({ success: false, "error-codes": ["timeout-or-duplicate"] });
      expect(await run(dup, token, { acceptReuse: true })).toBe(403);
    });
  });
});

describe("noteTurnstileConfig (issue 34)", () => {
  it("says the storefront needs the site key when the secret is set", () => {
    process.env.TURNSTILE_SECRET_KEY = "sec";
    noteTurnstileConfig();
    expect(log.info).toHaveBeenCalledWith(expect.stringContaining("TURNSTILE_SITE_KEY"));
    expect(log.warn).not.toHaveBeenCalled();
  });

  it("warns when only the site key is set, and says nothing when both are off", () => {
    noteTurnstileConfig();
    expect(log.info).not.toHaveBeenCalled();
    expect(log.warn).not.toHaveBeenCalled();
    process.env.TURNSTILE_SITE_KEY = "site";
    noteTurnstileConfig();
    expect(log.warn).toHaveBeenCalledWith(expect.stringContaining("TURNSTILE_SECRET_KEY"));
  });
});
