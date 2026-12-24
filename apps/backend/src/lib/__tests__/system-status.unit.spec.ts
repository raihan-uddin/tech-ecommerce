import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { INTEGRATIONS_MODULE } from "../../modules/integrations";
import { flushPurge, queuePurge } from "../cloudflare-purge";
import { CHECK_MS, forgetSystemStatus, KEEP_MS, systemStatus } from "../system-status";

const KEY = `key-${Math.random()}`;
const never = () => new Promise<never>(() => undefined);
const logger = { warn: jest.fn() } as never;

/** What each outside service answers; the checks are told apart by their address. */
let search: () => Promise<Response>;
let brevo: () => Promise<Response>;
let bucket: (url: string) => Promise<Response>;
let raw: jest.Mock;
let emailOn: boolean;
const calls: string[] = [];

const scope = {
  resolve: (name: string) =>
    ({
      [ContainerRegistrationKeys.PG_CONNECTION]: { raw },
      [INTEGRATIONS_MODULE]: {
        getConfig: async () => (emailOn ? { slug: "email", values: { api_key: KEY } } : null),
      },
      [Modules.FILE]: {
        retrieveFile: async (id: string) => ({ id, url: `https://files.test/${id}?sig=${KEY}` }),
      },
    })[name],
} as unknown as MedusaContainer;

const env = process.env;
beforeEach(() => {
  process.env = {
    ...env,
    MEILISEARCH_HOST: "http://search.test:7700",
    MEILISEARCH_API_KEY: KEY,
    S3_BUCKET: "media",
    CF_ZONE_ID: "zone1",
    CF_PURGE_TOKEN: KEY,
    STOREFRONT_URL: "https://shop.example",
  };
  delete process.env.REDIS_URL;
  forgetSystemStatus();
  calls.length = 0;
  emailOn = true;
  raw = jest.fn(async () => ({ rows: [{ waiting: "2", failed: "1" }] }));
  search = async () => Response.json({ results: [] });
  brevo = async () => Response.json({ email: "owner@example.test" });
  bucket = async () => new Response("<Code>NoSuchKey</Code>", { status: 404 });
  jest.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = String(input);
    calls.push(url);
    if (url.startsWith("http://search.test")) return search();
    if (url.startsWith("https://api.brevo.com")) return brevo();
    return bucket(url);
  });
});
afterEach(() => {
  process.env = env;
  jest.restoreAllMocks();
});

describe("system status (#1821)", () => {
  it("every part works; nothing outside is changed or sent", async () => {
    const { parts, emails } = await systemStatus(scope);
    expect(parts).toMatchObject({ database: "ok", search: "ok", email: "ok", storage: "ok" });
    expect(emails).toEqual({ waiting: 2, failed: 1, failed_days: 7 });
    expect(calls).toHaveLength(4);
    expect(calls.some((url) => /smtp|purge_cache/.test(url))).toBe(false);
  });

  it("not set up is not the same as down", async () => {
    for (const key of ["MEILISEARCH_HOST", "S3_BUCKET", "CF_ZONE_ID"]) delete process.env[key];
    emailOn = false;
    const { parts } = await systemStatus(scope);
    expect(parts).toEqual({
      database: "ok",
      redis: "not_configured",
      search: "not_configured",
      email: "not_configured",
      storage: "not_configured",
      purge: "not_configured",
    });
    expect(calls).toEqual([]);
  });

  it("refused keys, a missing bucket and lost connections are down, without a reason", async () => {
    search = async () => Response.json({ code: "invalid_api_key", message: KEY }, { status: 403 });
    brevo = async () => Response.json({ message: KEY }, { status: 401 });
    // Only the private bucket is missing.
    bucket = async (url) =>
      new Response(`<Code>${url.includes("/private/") ? "NoSuchBucket" : "NoSuchKey"}</Code>`, {
        status: 404,
      });
    raw.mockRejectedValue(new Error("connect ECONNREFUSED 10.0.0.5:5432"));
    const status = await systemStatus(scope);
    expect(status.parts).toMatchObject({
      database: "down",
      search: "down",
      email: "down",
      storage: "down",
    });
    expect(status.emails).toBeNull();
    const text = JSON.stringify(status);
    expect(text).not.toContain(KEY);
    expect(text).not.toMatch(/https?:|\.test|ECONN|NoSuch|invalid_api_key|10\.0\.0/);
  });

  it("services that hang are all given up after the same few seconds", async () => {
    search = brevo = bucket = never;
    raw.mockImplementation(never);
    const at = Date.now();
    const { parts } = await systemStatus(scope);
    expect(Date.now() - at).toBeLessThan(CHECK_MS + 1000);
    expect(parts).toMatchObject({
      database: "down",
      search: "down",
      email: "down",
      storage: "down",
    });
  });

  it("the answer is kept for a while, also for staff who ask at the same moment", async () => {
    const now = Date.now();
    const [first, second] = await Promise.all([
      systemStatus(scope, now),
      systemStatus(scope, now + KEEP_MS - 1),
    ]);
    expect(second).toBe(first);
    expect(calls).toHaveLength(4);
    await systemStatus(scope, now + KEEP_MS);
    expect(calls).toHaveLength(8);
  });

  it("the refresh at Cloudflare shows how the last real one went", async () => {
    const purge = async (ok: boolean) => {
      queuePurge(logger, { urls: ["https://shop.example/p1"] });
      const answer = async () =>
        ok
          ? new Response("{}")
          : new Response("{}", { status: 429, headers: { "retry-after": "0.001" } });
      await flushPurge(process.env, answer as typeof fetch);
      forgetSystemStatus();
      return systemStatus(scope);
    };
    expect((await systemStatus(scope)).parts.purge).toBe("unknown");
    const failed = await purge(false);
    expect(failed.parts.purge).toBe("down");
    expect(failed.purge.last_failed_at).toBe(failed.purge.last_at);
    await new Promise((r) => setTimeout(r, 5));
    const worked = await purge(true);
    expect(worked.parts.purge).toBe("ok");
    expect(worked.purge.last_failed_at).toBe(failed.purge.last_failed_at);
    expect(worked.purge.last_at! > failed.purge.last_at!).toBe(true);
  });
});
