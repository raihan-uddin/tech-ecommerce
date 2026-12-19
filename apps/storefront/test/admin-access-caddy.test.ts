import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { request } from "node:http";
import { createServer } from "node:net";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// ADMIN_ACCESS (owner decision, 19 Dec 2026): admin.<domain> imports the Cloudflare Access check
// (forward_auth to access-verify, issue 676) unless the env file says exactly ADMIN_ACCESS=off.
// Runs the real pinned Caddy image (skipped without Docker). No access-verify or Medusa runs here,
// so a request the check would send to the verifier answers 502 (closed), and admin.'s own
// robots.txt (answered by Caddy) is reachable only when the check is off.

const root = new URL("../../../", import.meta.url).pathname;
const caddyfilePath = join(root, "infra/caddy/Caddyfile");
const caddyfile = readFileSync(caddyfilePath, "utf8");
const image = /image:\s*(caddy:\S+)/.exec(
  readFileSync(join(root, "infra/compose.prod.yaml"), "utf8"),
)?.[1];
const hasDocker = spawnSync("docker", ["info"], { stdio: "ignore" }).status === 0;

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

async function start(env: string[]) {
  port = await freePort();
  execFileSync("docker", [
    "run",
    "-d",
    "--rm",
    "--name",
    name,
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
const stop = () => spawnSync("docker", ["rm", "-f", name], { stdio: "ignore" });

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

  it("the check is skipped only for the exact value off (default on)", () => {
    expect(caddyfile).toContain('@cloudflare_access expression `"{$ADMIN_ACCESS:on}" != "off"`');
    expect(caddyfile).toMatch(/forward_auth @cloudflare_access access-verify:9100 \{/);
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
  });
});

describe.skipIf(!hasDocker || !image)("ADMIN_ACCESS in Caddy (pinned image)", () => {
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

      it("every admin. request goes to the verifier first (502 here: closed)", async () => {
        for (const path of ["/robots.txt", "/app", "/cms", "/auth/user/emailpass"]) {
          expect([path, (await send(`admin.${DOMAIN}`, path)).status]).toEqual([path, 502]);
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

    it("the admin's paths go straight to the apps (502 here: none is running), others 404", async () => {
      expect((await send(`admin.${DOMAIN}`, "/app")).status).toBe(502);
      expect((await send(`admin.${DOMAIN}`, "/cms")).status).toBe(502);
      expect((await send(`admin.${DOMAIN}`, "/static/x.csv")).status).toBe(404);
      expect((await send(`admin.${DOMAIN}`, "/")).headers.location).toBe("/app");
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
