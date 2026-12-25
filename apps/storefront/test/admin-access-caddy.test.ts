import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { request } from "node:http";
import { createServer } from "node:net";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { canRunCaddy } from "./docker";

// ADMIN_ACCESS (owner decision, 19 Dec 2026): admin.<domain> imports the Cloudflare Access check
// (forward_auth to access-verify, issue 676) unless the env file says exactly ADMIN_ACCESS=off.
// The CMS (/cms, /_next) stays behind the check in every mode (security review of #1474, M1).
// Runs the real pinned Caddy image (skipped without Docker, except in CI: ./docker.ts) next to a
// stand-in verifier that refuses everything (403); no app runs, so a request passed straight on
// answers 502.

const root = new URL("../../../", import.meta.url).pathname;
const caddyfilePath = join(root, "infra/caddy/Caddyfile");
const caddyfile = readFileSync(caddyfilePath, "utf8");
const image = /image:\s*(caddy:\S+)/.exec(
  readFileSync(join(root, "infra/compose.prod.yaml"), "utf8"),
)?.[1];
const canRun = canRunCaddy(image);

const DOMAIN = "shop.test";
const name = `caddy-admin-access-test-${process.pid}`;
let port = 0;

const site = (address: string) => {
  const start = caddyfile.indexOf(`${address} {`);
  expect(start, address).toBeGreaterThan(-1);
  return caddyfile.slice(start, caddyfile.indexOf("\n}\n", start));
};

function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const srv = createServer().listen(0, "127.0.0.1", () => {
      const p = (srv.address() as { port: number }).port;
      srv.close(() => resolve(p));
    });
  });
}

type Res = { status: number; body: string; headers: Record<string, string | string[] | undefined> };
function send(host: string, path: string, method = "GET") {
  return new Promise<Res>((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port, method, path, headers: { host } }, (res) => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (c: string) => (body += c));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, body, headers: res.headers }));
    });
    req.on("error", reject);
    req.end();
  });
}

// A stand-in verifier on the same Docker network that refuses everything with 403, so a request
// the check sends there answers 403, while one passed straight to a (missing) app answers 502.
const net = `${name}-net`;
const verifier = `${name}-verifier`;

async function start(env: string[]) {
  port = await freePort();
  execFileSync("docker", ["network", "create", net], { stdio: "ignore" });
  execFileSync("docker", [
    "run",
    "-d",
    "--rm",
    "--name",
    verifier,
    "--network",
    net,
    "--network-alias",
    "access-verify",
    image!,
    "caddy",
    "respond",
    "--listen",
    ":9100",
    "--status",
    "403",
  ]);
  execFileSync("docker", [
    "run",
    "-d",
    "--rm",
    "--name",
    name,
    "--network",
    net,
    "-p",
    `127.0.0.1:${port}:8080`,
    "-e",
    `DOMAIN=${DOMAIN}`,
    ...env.flatMap((e) => ["-e", e]),
    "-v",
    `${caddyfilePath}:/etc/caddy/Caddyfile:ro`,
    image!,
  ]);
  for (let i = 0; i < 50; i++) {
    try {
      await send(`api.${DOMAIN}`, "/nothing");
      return;
    } catch {
      await new Promise((r) => setTimeout(r, 200));
    }
  }
  throw new Error("Caddy did not start");
}
const stop = () => {
  spawnSync("docker", ["rm", "-f", name, verifier], { stdio: "ignore" });
  spawnSync("docker", ["network", "rm", net], { stdio: "ignore" });
};

/** The adapted JSON config Caddy builds from the Caddyfile with these env values. */
function adapt(env: string[]): string {
  return execFileSync(
    "docker",
    [
      "run",
      "--rm",
      "-e",
      `DOMAIN=${DOMAIN}`,
      ...env.flatMap((e) => ["-e", e]),
      "-v",
      `${caddyfilePath}:/etc/caddy/Caddyfile:ro`,
      image!,
      "caddy",
      "adapt",
      "--config",
      "/etc/caddy/Caddyfile",
    ],
    { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
  );
}

describe("ADMIN_ACCESS in the repo files", () => {
  const admin = site("http://admin.{$DOMAIN}:8080");

  it("admin. imports the Access check before any handler; api. and the shop never do", () => {
    expect(admin).toMatch(/^\s*import cloudflare_access$/m);
    expect(admin.indexOf("import cloudflare_access")).toBeLessThan(admin.indexOf("handle"));
    expect(site("http://api.{$DOMAIN}:8080")).not.toMatch(/cloudflare_access/);
    expect(site("http://{$DOMAIN}:8080")).not.toMatch(/cloudflare_access/);
  });

  it("the check is skipped only for the exact value off (default on), never for the CMS", () => {
    expect(caddyfile).toContain(
      "@cloudflare_access expression `\"{$ADMIN_ACCESS:on}\" != \"off\" || path('/cms', '/cms/*', '/_next/*')`",
    );
    expect(caddyfile).toMatch(/forward_auth @cloudflare_access access-verify:9100 \{/);
    // Everything the CMS container is sent on admin. is inside that path list.
    expect(admin).toMatch(/^\s*@cms path \/cms \/cms\/\* \/_next\/\*$/m);
  });

  it("admin. is never indexed, in either mode", () => {
    expect(admin).toMatch(/^\s*header X-Robots-Tag "noindex, nofollow"$/m);
    expect(admin).toMatch(/handle \/robots\.txt \{/);
  });

  it("compose passes ADMIN_ACCESS to Caddy with on as the default, and the env example says on", () => {
    const compose = readFileSync(join(root, "infra/compose.prod.yaml"), "utf8");
    expect(compose).toContain("ADMIN_ACCESS: ${ADMIN_ACCESS:-on}");
    const env = readFileSync(join(root, "infra/production.env.example"), "utf8");
    expect(/^ADMIN_ACCESS=on$/m.test(env)).toBe(true);
    // Staff two-factor (review of #1474, M1c): passed to the backend, never a value in git.
    expect(compose).toContain("AUTH_MFA_ENCRYPTION_KEY: ${AUTH_MFA_ENCRYPTION_KEY:-}");
    expect(/^AUTH_MFA_ENCRYPTION_KEY=$/m.test(env)).toBe(true);
  });
});

describe.skipIf(!canRun)("ADMIN_ACCESS in Caddy (pinned image)", () => {
  it("caddy adapt works in every mode, and the matcher reflects the value", () => {
    expect(adapt([])).toContain('\\"on\\" != \\"off\\"');
    expect(adapt(["ADMIN_ACCESS=on"])).toContain('\\"on\\" != \\"off\\"');
    expect(adapt(["ADMIN_ACCESS=off"])).toContain('\\"off\\" != \\"off\\"');
    expect(adapt(["ADMIN_ACCESS=Off"])).toContain('\\"Off\\" != \\"off\\"');
  }, 60_000);

  for (const env of [[], ["ADMIN_ACCESS=on"], ["ADMIN_ACCESS=Off"], ["ADMIN_ACCESS=no"]]) {
    describe(`Access check on (${env.join() || "unset"})`, () => {
      beforeAll(() => start(env), 60_000);
      afterAll(stop);

      it("every admin. request goes to the verifier first (its 403 here)", async () => {
        for (const path of ["/robots.txt", "/app", "/cms", "/auth/user/emailpass", "/auth/mfa/x"]) {
          expect([path, (await send(`admin.${DOMAIN}`, path)).status]).toEqual([path, 403]);
        }
      });
    });
  }

  describe("Access check off (ADMIN_ACCESS=off)", () => {
    beforeAll(() => start(["ADMIN_ACCESS=off"]), 60_000);
    afterAll(stop);

    it("admin. answers without the verifier: robots.txt disallows everything, noindex header", async () => {
      const res = await send(`admin.${DOMAIN}`, "/robots.txt");
      expect(res.status).toBe(200);
      expect(res.body).toBe("User-agent: *\nDisallow: /");
      expect(res.headers["x-robots-tag"]).toBe("noindex, nofollow");
    });

    it("Medusa's admin goes straight to Medusa (502 here: none is running), others 404", async () => {
      for (const path of ["/app", "/app/login", "/auth/user/emailpass", "/auth/mfa/x"]) {
        expect([path, (await send(`admin.${DOMAIN}`, path)).status]).toEqual([path, 502]);
      }
      expect((await send(`admin.${DOMAIN}`, "/static/x.csv")).status).toBe(404);
      expect((await send(`admin.${DOMAIN}`, "/")).headers.location).toBe("/app");
    });

    it("the CMS stays behind the Access check, however the path is spelt", async () => {
      for (const path of [
        "/cms",
        "/cms/",
        "/cms/login",
        "/cms/api/users/login",
        "/CMS/api/users/login",
        "//cms/api/users/login",
        "/cms/%2e%2e/cms/api/users/login",
        "/_next/static/x.js",
      ]) {
        const res = await send(`admin.${DOMAIN}`, path, "POST");
        expect([path, res.status]).toEqual([path, 403]);
      }
    });

    it("the admin stays off the api. and shop hosts", async () => {
      for (const path of ["/app", "/admin/users", "/auth/user/emailpass", "/auth/session"]) {
        expect([path, (await send(`api.${DOMAIN}`, path)).status]).toEqual([path, 404]);
      }
      for (const path of ["/cms", "/cms/api/users/login", "/admin"]) {
        expect([path, (await send(DOMAIN, path)).status]).toEqual([path, 404]);
      }
    });
  });
});
