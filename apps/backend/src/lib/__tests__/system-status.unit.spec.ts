import { randomBytes } from "node:crypto";
import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { INTEGRATIONS_MODULE } from "../../modules/integrations";
import { encryptField } from "../../modules/integrations/service";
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
let emailMode: string;
let keyReadable: boolean;
let credentials: Record<string, string>;
/** What the setting `order_alerts` gives. */
let alerts: () => Promise<unknown>;
const calls: string[] = [];

const scope = {
  hasRegistration: () => true,
  resolve: (name: string) =>
    ({
      [ContainerRegistrationKeys.PG_CONNECTION]: { raw },
      [INTEGRATIONS_MODULE]: {
        getRow: async () => {
          if (!keyReadable) throw new Error("connect ECONNREFUSED 10.0.0.5:5432");
          const settings = {
            provider: "brevo",
            mode: emailMode,
            from_email: "a@shop.example",
            from_name: "Shop",
          };
          return emailOn ? { slug: "email", settings, credentials } : null;
        },
      },
      shop_settings: { getSetting: () => alerts() },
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
  emailOn = keyReadable = true;
  emailMode = "live";
  alerts = async () => ({ emails: ["owner@example.test"] });
  process.env.SETTINGS_ENCRYPTION_KEY = randomBytes(32).toString("base64");
  credentials = { api_key: encryptField("email", "api_key", KEY) };
  raw = jest.fn(async (sql: string) => ({
    rows: /sales_channel_stock_location/.test(sql)
      ? [
          { name: "Banani", left_module: "sales_channel" },
          { name: "Banani", left_module: "sales_channel" },
          { name: "Uttara pickup", left_module: "stock_location" },
        ]
      : [{ waiting: "2", failed: "1", n: 3 }],
  }));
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
    const { parts, emails, deleted_locations_linked, private_files } = await systemStatus(scope);
    expect(deleted_locations_linked).toEqual(["Banani"]);
    expect(parts).toMatchObject({ database: "ok", search: "ok", email: "ok", storage: "ok" });
    expect(emails).toEqual({ waiting: 2, failed: 1, failed_days: 7 });
    expect(private_files).toBe(3);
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
    expect(status.private_files).toBeNull();
    const text = JSON.stringify(status);
    expect(text).not.toContain(KEY);
    expect(text).not.toMatch(/https?:|\.test|ECONN|NoSuch|invalid_api_key|10\.0\.0/);
  });

  it("the database is down: Brevo was not asked, so email is not known", async () => {
    keyReadable = false;
    raw.mockRejectedValue(new Error("connect ECONNREFUSED 10.0.0.5:5432"));
    expect((await systemStatus(scope)).parts).toMatchObject({ database: "down", email: "unknown" });
    expect(calls.some((url) => url.includes("brevo"))).toBe(false);
  });

  it("the database works but the saved key cannot be read: no email goes out, so email is down", async () => {
    expect((await systemStatus(scope)).email_key_unreadable).toBe(false);
    forgetSystemStatus();
    calls.length = 0;
    credentials = { api_key: "enc:v1:not-an-envelope" };
    const { parts, email_key_unreadable } = await systemStatus(scope);
    expect([parts.database, parts.email, email_key_unreadable]).toEqual(["ok", "down", true]);
    expect(calls.some((url) => url.includes("brevo"))).toBe(false);
  });

  it("the key was not read this time, but the database answers: not known, never a false alarm", async () => {
    keyReadable = false;
    const { parts, email_key_unreadable } = await systemStatus(scope);
    expect([parts.database, parts.email, email_key_unreadable]).toEqual(["ok", "unknown", false]);
  });

  it("test mode is told apart from real sending", async () => {
    expect((await systemStatus(scope)).email_test_mode).toBe(false);
    forgetSystemStatus();
    emailMode = "sandbox";
    const { parts, email_test_mode } = await systemStatus(scope);
    expect([parts.email, email_test_mode]).toEqual(["ok", true]);
  });

  it("says when no order alert address is set (issue 2135), and only then", async () => {
    const state = async (answer: typeof alerts) => {
      alerts = answer;
      forgetSystemStatus();
      return (await systemStatus(scope)).order_alerts;
    };
    expect(await state(async () => ({ emails: ["owner@example.test"] }))).toBe(true);
    expect(await state(async () => ({ emails: [] }))).toBe(false);
    expect(await state(async () => null)).toBe(false);
    expect(await state(() => Promise.reject(new Error("database is away")))).toBeNull();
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

  it("one refused group of a large refresh is a failed refresh, whichever ends last", async () => {
    queuePurge(logger, {
      urls: Array.from({ length: 150 }, (_, i) => `https://shop.example/${i}`),
    });
    const answer = async (_url: unknown, init?: RequestInit) => {
      const first = String(init!.body).includes('"https://shop.example/0"');
      if (first) return new Response("{}", { status: 429, headers: { "retry-after": "0.001" } });
      await new Promise((r) => setTimeout(r, 50));
      return new Response("{}");
    };
    expect(await flushPurge(process.env, answer as typeof fetch)).toBe(2);
    expect((await systemStatus(scope)).parts.purge).toBe("down");
  });
});
