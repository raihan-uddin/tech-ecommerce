import { readdirSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";

// Payload's REST routes answer a bare 404, without starting Payload, unless this process is the
// CMS container (PAYLOAD_ADMIN=on), the settings are good and the request came to the CMS host
// (issue 1303, security review of #1308).

const route = await import("../src/app/(payload)/cms/api/[...slug]/route.ts");
const config = await (await import("../src/payload.config.ts")).default;
const METHODS = ["GET", "POST", "PATCH", "PUT", "DELETE", "OPTIONS"] as const;
const domain = (JSON.parse(process.env.TN_SITE!) as { domains: string[] }).domains[0]!;

const call = async (method: (typeof METHODS)[number], headers: Record<string, string>) => {
  try {
    return (await route[method](
      new Request(`https://${headers.host ?? "x"}/cms/api/users/login`, { method, headers }),
      { params: Promise.resolve({ slug: ["users", "login"] }) },
    )) as Response;
  } catch (error) {
    return error as Error;
  }
};
const isBare404 = async (res: Response | Error) =>
  res instanceof Response && res.status === 404 && (await res.clone().text()) === "";

const cmsContainer = {
  NODE_ENV: "production",
  PAYLOAD_ENABLED: "on",
  PAYLOAD_ADMIN: "on",
  PAYLOAD_SECRET: "s".repeat(64),
  // Nothing listens there: a request that gets through fails inside Payload, not with a 404.
  PAYLOAD_DATABASE_URL: "postgres://payload:x@127.0.0.1:1/payload",
  PAYLOAD_SERVER_URL: `https://admin.${domain}`,
};
const stub = (env: Record<string, string>) => {
  for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
};

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("/cms/api", () => {
  it("is a bare 404 for every method in the shop container (no PAYLOAD_ADMIN)", async () => {
    stub({ ...cmsContainer, PAYLOAD_ADMIN: "" });
    for (const method of METHODS)
      expect([method, await isBare404(await call(method, { host: `admin.${domain}` }))]).toEqual([
        method,
        true,
      ]);
  });

  it("is a bare 404 on the shop host, for a forwarded action, or with weak settings", async () => {
    stub(cmsContainer);
    expect(await isBare404(await call("POST", { host: domain }))).toBe(true);
    expect(
      await isBare404(await call("POST", { host: `admin.${domain}`, "x-action-forwarded": "1" })),
    ).toBe(true);
    stub({ PAYLOAD_SECRET: "change-me" });
    expect(await isBare404(await call("POST", { host: `admin.${domain}` }))).toBe(true);
  });

  it("reaches Payload in the CMS container on the CMS host", async () => {
    stub(cmsContainer);
    expect(await isBare404(await call("GET", { host: `admin.${domain}` }))).toBe(false);
  }, 30_000);
});

describe("Payload config", () => {
  it("no collection slug is also a storefront /api route", () => {
    const own = readdirSync(new URL("../src/app/api/", import.meta.url));
    const slugs = config.collections.map((c) => c.slug);
    expect(slugs.filter((s) => own.includes(s))).toEqual([]);
    expect(config.routes).toMatchObject({ admin: "/cms", api: "/cms/api" });
  });
});
