import { afterEach, describe, expect, it, vi } from "vitest";
import { buildEvent, parseDsn, reportError, scrub } from "../src/lib/error-tracking.ts";

const DSN = "https://publickey@errors.test/42";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("scrub", () => {
  it("removes emails and phone numbers in every common form", () => {
    const text = scrub(
      "Customer rahim.uddin@mail.test, 01712-345678 / +880 1712 345678 / ০১৭১২৩৪৫৬৭৮ not saved",
    );
    expect(text).toBe("Customer [email], [number] / [number] / [number] not saved");
  });

  it("keeps short numbers (status codes, ports) and cuts long text", () => {
    expect(scrub("Medusa /store/carts: 503 at 127.0.0.1:9000")).toBe(
      "Medusa /store/carts: 503 at 127.0.0.1:9000",
    );
    expect(scrub("x".repeat(5000))).toHaveLength(300);
  });
});

describe("parseDsn", () => {
  it("builds the envelope endpoint, also under a path prefix (self-hosted)", () => {
    expect(parseDsn(DSN)).toEqual({
      endpoint: "https://errors.test/api/42/envelope/",
      key: "publickey",
    });
    expect(parseDsn("http://k@glitchtip:8000/errors/7")?.endpoint).toBe(
      "http://glitchtip:8000/errors/api/7/envelope/",
    );
  });

  it("is null when unset or malformed", () => {
    expect(parseDsn(undefined)).toBeNull();
    expect(parseDsn("")).toBeNull();
    expect(parseDsn("https://errors.test/42")).toBeNull();
  });
});

describe("buildEvent", () => {
  it("carries type, scrubbed message, stack and tags, and nothing personal", () => {
    const cause = new TypeError("fetch failed for rahim@mail.test");
    const error = new Error("Order for 01712345678 at House 12, Road 5 failed", { cause });
    const event = buildEvent(
      error,
      { app: "storefront", route: "/[locale]/checkout", empty: undefined },
      { environment: "shop-staging", release: "v1.2.3" },
    );
    const json = JSON.stringify(event);
    expect(json).not.toContain("01712345678");
    expect(json).not.toContain("rahim@mail.test");
    expect(event.exception.values.map((v) => v.type)).toEqual(["TypeError", "Error"]);
    expect(event.exception.values[1]?.value).toBe("Order for [number] at House 12, Road 5 failed");
    expect(event.exception.values[1]?.stacktrace.frames.length).toBeGreaterThan(0);
    expect(event.tags).toEqual({ app: "storefront", route: "/[locale]/checkout" });
    expect(event).toMatchObject({ environment: "shop-staging", release: "v1.2.3" });
    // The allow-list: no request, user, breadcrumbs, extra or contexts.
    expect(Object.keys(event).sort()).toEqual(
      [
        "environment",
        "event_id",
        "exception",
        "level",
        "platform",
        "release",
        "tags",
        "timestamp",
      ].sort(),
    );
  });

  it("accepts a thrown value that is not an Error", () => {
    expect(buildEvent("boom").exception.values[0]).toMatchObject({ type: "Error", value: "boom" });
  });
});

describe("reportError", () => {
  it("does nothing without SENTRY_DSN", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    vi.stubEnv("SENTRY_DSN", "");
    expect(await reportError(new Error("x"))).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("posts one envelope to the DSN's project, with release and environment", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    vi.stubEnv("SENTRY_DSN", DSN);
    vi.stubEnv("SENTRY_ENVIRONMENT", "shop-prod");
    vi.stubEnv("SENTRY_RELEASE", "v9.9.9");
    expect(await reportError(new Error("Mail to a@b.test failed"), { app: "storefront" })).toBe(
      true,
    );
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://errors.test/api/42/envelope/");
    expect((init.headers as Record<string, string>)["x-sentry-auth"]).toContain(
      "sentry_key=publickey",
    );
    const event = JSON.parse(String(init.body).split("\n")[2] ?? "");
    expect(event).toMatchObject({ environment: "shop-prod", release: "v9.9.9" });
    expect(event.exception.values[0].value).toBe("Mail to [email] failed");
  });

  it("never throws when the service is down, and stops after the minute's limit", async () => {
    vi.stubEnv("SENTRY_DSN", DSN);
    const fetchMock = vi.fn().mockRejectedValue(new TypeError("fetch failed"));
    vi.stubGlobal("fetch", fetchMock);
    for (let i = 0; i < 40; i++) expect(await reportError(new Error("down"))).toBe(false);
    // 30 a minute across this file's earlier test too.
    expect(fetchMock.mock.calls.length).toBeLessThanOrEqual(30);
    expect(fetchMock.mock.calls.length).toBeGreaterThan(20);
  });
});
