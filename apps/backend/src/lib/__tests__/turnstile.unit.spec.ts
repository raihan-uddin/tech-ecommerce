import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { SITEVERIFY_URL, turnstileGuard, verifyTurnstile } from "../turnstile";

const answer = (body: object, status = 200) =>
  jest.fn(async () => new Response(JSON.stringify(body), { status }));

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

const warn = jest.fn();
const req = (token?: string, ip = "203.0.113.7") =>
  ({
    ip,
    headers: token === undefined ? {} : { "x-turnstile-token": token },
    scope: { resolve: () => ({ warn }) },
  }) as unknown as MedusaRequest;

/** Runs the guard once: "next" when it let the request through, else the status code. */
async function run(fetchFn: jest.Mock, token?: string) {
  const r = res();
  const next = jest.fn();
  await turnstileGuard(fetchFn as never)(req(token), r, next);
  return next.mock.calls.length ? "next" : r.statusCode;
}

let n = 0;
const fresh = () => `token-${++n}`;

describe("verifyTurnstile (issue 34)", () => {
  it("posts secret, response and the shopper's IP as a form to siteverify", async () => {
    const fetchFn = answer({ success: true });
    expect((await verifyTurnstile("sec", "tok", "203.0.113.7", fetchFn as never)).result).toBe(
      "ok",
    );
    const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(SITEVERIFY_URL);
    expect(init.method).toBe("POST");
    const body = init.body as URLSearchParams;
    expect(Object.fromEntries(body)).toEqual({
      secret: "sec",
      response: "tok",
      remoteip: "203.0.113.7",
    });
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it("does not send a private address (the storefront server's own)", async () => {
    const fetchFn = answer({ success: true });
    await verifyTurnstile("sec", "tok", "172.18.0.5", fetchFn as never);
    const body = (fetchFn.mock.calls[0] as unknown as [string, RequestInit])[1]
      .body as URLSearchParams;
    expect(body.has("remoteip")).toBe(false);
  });

  it("is invalid when Cloudflare rejects the token", async () => {
    const fetchFn = answer({ success: false, "error-codes": ["invalid-input-response"] });
    expect(await verifyTurnstile("sec", "tok", undefined, fetchFn as never)).toEqual({
      result: "invalid",
      codes: ["invalid-input-response"],
    });
  });

  it("is an error (not the visitor's fault) on Cloudflare's or our configuration errors", async () => {
    for (const code of ["internal-error", "invalid-input-secret"]) {
      const fetchFn = answer({ success: false, "error-codes": [code] });
      expect((await verifyTurnstile("sec", "tok", undefined, fetchFn as never)).result).toBe(
        "error",
      );
    }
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
  afterEach(() => {
    delete process.env.TURNSTILE_SECRET_KEY;
    warn.mockClear();
  });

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
      const fetchFn = answer({ success: true });
      const r = res();
      const next = jest.fn();
      await turnstileGuard(fetchFn as never)(req(), r, next);
      expect(r.statusCode).toBe(403);
      expect(r.json).toHaveBeenCalledWith(expect.objectContaining({ type: "turnstile_failed" }));
      expect(next).not.toHaveBeenCalled();
      expect(fetchFn).not.toHaveBeenCalled();
    });

    it("refuses an over-long token without asking Cloudflare", async () => {
      const fetchFn = answer({ success: true });
      expect(await run(fetchFn, "x".repeat(2049))).toBe(403);
      expect(fetchFn).not.toHaveBeenCalled();
    });

    it("lets a valid token through and refuses one Cloudflare rejects (fail closed)", async () => {
      expect(await run(answer({ success: true }), fresh())).toBe("next");
      const bad = answer({ success: false, "error-codes": ["timeout-or-duplicate"] });
      expect(await run(bad, fresh())).toBe(403);
    });

    it("lets the request through with a warning when siteverify fails (fail open)", async () => {
      const down = jest.fn(async () => {
        throw new TypeError("fetch failed");
      });
      expect(await run(down, fresh())).toBe("next");
      expect(warn).toHaveBeenCalledWith(expect.stringContaining("Turnstile check skipped"));
    });

    it("accepts a verified token once more (two calls from one form), then no more", async () => {
      const token = fresh();
      const fetchFn = answer({ success: true });
      expect(await run(fetchFn, token)).toBe("next");
      // Cloudflare would now say "duplicate"; the second use is allowed without asking.
      const dup = answer({ success: false, "error-codes": ["timeout-or-duplicate"] });
      expect(await run(dup, token)).toBe("next");
      expect(dup).not.toHaveBeenCalled();
      expect(await run(dup, token)).toBe(403);
    });

    it("does not allow a reuse of a token that failed open or was rejected", async () => {
      const token = fresh();
      const down = jest.fn(async () => {
        throw new TypeError("fetch failed");
      });
      await run(down, token);
      const bad = answer({ success: false, "error-codes": ["invalid-input-response"] });
      expect(await run(bad, token)).toBe(403);
    });
  });
});
