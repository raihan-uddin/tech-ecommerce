import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { request } from "node:http";
import { createServer } from "node:net";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { canRunCaddy } from "./docker";

// panel.<domain>, the new admin (issue 2308): public, with no Cloudflare Access step (owner, 31 Dec
// 2026), never indexed, its headers and body limits set, the visitor's address replaced, and
// everything else goes to the admin container. Runs the real pinned Caddy image (skipped without
// Docker, except in CI) next to a stand-in verifier that refuses everything (403: admin. keeps its
// check) and a stand-in admin (the pinned Node image) that answers with what it was sent.

const root = new URL("../../../", import.meta.url).pathname;
const caddyfilePath = join(root, "infra/caddy/Caddyfile");
const caddyfile = readFileSync(caddyfilePath, "utf8");
const composeFile = readFileSync(join(root, "infra/compose.prod.yaml"), "utf8");
const image = /image:\s*(caddy:\S+)/.exec(composeFile)?.[1];
const nodeImage = /image:\s*(node:\S+)/.exec(composeFile)?.[1];
const canRun = canRunCaddy(image);

const DOMAIN = "shop.test";
const PANEL = `panel.${DOMAIN}`;
const name = `caddy-panel-test-${process.pid}`;
const net = `${name}-net`;
const helpers = [`${name}-verifier`, `${name}-admin`];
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
function send(
  host: string,
  path: string,
  method = "GET",
  headers: Record<string, string> = {},
  body?: Buffer,
) {
  return new Promise<Res>((resolve, reject) => {
    const req = request(
      { host: "127.0.0.1", port, method, path, headers: { host, ...headers } },
      (res) => {
        let text = "";
        res.setEncoding("utf8");
        res.on("data", (c: string) => (text += c));
        res.on("end", () =>
          resolve({ status: res.statusCode ?? 0, body: text, headers: res.headers }),
        );
      },
    );
    req.on("error", reject);
    req.end(body);
  });
}

// Answers 200 with the path, the body's size and the address headers it received; /login also
// sends the app's own Content-Security-Policy.
const ECHO = `require("node:http").createServer((req, res) => {
  let bytes = 0;
  req.on("data", (c) => (bytes += c.length));
  req.on("end", () => {
    const h = { "content-type": "application/json" };
    if (req.url === "/login") h["content-security-policy"] = "default-src 'self'; frame-ancestors 'none'";
    res.writeHead(200, h);
    res.end(JSON.stringify({ app: "panel-app", path: req.url, bytes, ip: req.headers["cf-connecting-ip"],
      xff: req.headers["x-forwarded-for"], real: req.headers["x-real-ip"], proto: req.headers["x-forwarded-proto"] }));
  });
}).listen(3100, "0.0.0.0");`;

function helper(container: string, alias: string, args: string[]) {
  execFileSync("docker", [
    "run",
    "-d",
    "--rm",
    "--name",
    container,
    "--network",
    net,
    "--network-alias",
    alias,
    ...args,
  ]);
}

async function start(env: string[]) {
  port = await freePort();
  execFileSync("docker", ["network", "create", net], { stdio: "ignore" });
  helper(helpers[0]!, "access-verify", [
    image!,
    "caddy",
    "respond",
    "--listen",
    ":9100",
    "--status",
    "403",
  ]);
  helper(helpers[1]!, "admin", [nodeImage!, "node", "-e", ECHO]);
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
  for (let i = 0; i < 100; i++) {
    try {
      if ((await send(PANEL, "/nothing")).status === 200) return;
    } catch {
      await new Promise((r) => setTimeout(r, 200));
    }
  }
  throw new Error("Caddy did not start");
}
const stop = () => {
  spawnSync("docker", ["rm", "-f", name, ...helpers], { stdio: "ignore" });
  spawnSync("docker", ["network", "rm", net], { stdio: "ignore" });
};

describe("panel. in the repo files", () => {
  const panel = site("http://panel.{$DOMAIN}:8080");

  it("has no Access check: the app's own sign-in is the door", () => {
    expect(panel).not.toMatch(/forward_auth|cloudflare_access|ADMIN_ACCESS/);
  });

  it("sends everything but robots.txt to the admin container only", () => {
    expect(panel.match(/import upstream \S+/g)).toEqual(["import upstream admin:3100"]);
    expect(panel).toMatch(/^\s*X-Robots-Tag "noindex, nofollow"$/m);
    // The same snippet as every other site: it replaces the visitor's address headers.
    expect(panel).toMatch(/^\s*import upstream admin:3100$/m);
  });

  it("compose: the admin service is in its own profile, internal, read-only and limited", () => {
    const start = composeFile.indexOf("\n  admin:\n");
    expect(start).toBeGreaterThan(-1);
    const service = composeFile.slice(start, composeFile.indexOf("\n\n", start + 1));
    expect(service).toContain("profiles: [admin]");
    expect(service).toContain("MEDUSA_BACKEND_URL: http://medusa-server:9000");
    expect(service).toContain("read_only: true");
    expect(service).toContain("init: true");
    expect(service).toContain("mem_limit: ${ADMIN_MEM_LIMIT:-384m}");
    expect(service).not.toMatch(/^\s*ports:/m);
    // The session cookie's production settings are compiled in by `next build` (#2320 re-check).
    expect(service).toContain("NODE_ENV: production");
  });

  it("the image runs the standalone server of `next build`, in production mode", () => {
    const dockerfile = readFileSync(join(root, "infra/docker/admin.Dockerfile"), "utf8");
    const runtime = dockerfile.slice(dockerfile.indexOf("AS runtime"));
    expect(runtime).toMatch(/^ENV NODE_ENV=production /m);
    expect(runtime).toMatch(/^CMD \["node", "apps\/admin\/server\.js"\]$/m);
    expect(dockerfile).not.toMatch(/next (dev|start)/);
    expect(dockerfile).not.toMatch(/^EXPOSE .*:/m);
  });
});

describe.skipIf(!canRun)("panel. in Caddy (pinned image)", () => {
  const app = (res: Res) => JSON.parse(res.body) as Record<string, unknown>;

  for (const env of [[], ["ADMIN_ACCESS=off"]])
    describe(`ADMIN_ACCESS ${env.join() || "unset"}`, () => {
      beforeAll(() => start(env), 90_000);
      afterAll(stop);

      it("every other path, the Next.js files included, goes to the admin container", async () => {
        for (const path of ["/", "/login", "/_next/static/x.js", "/cms", "/app", "/api/session"]) {
          for (const method of ["GET", "POST"]) {
            const res = await send(PANEL, path, method);
            expect([method, path, res.status, app(res).app]).toEqual([
              method,
              path,
              200,
              "panel-app",
            ]);
          }
        }
      });

      it("a visitor's own address headers never reach the app", async () => {
        const res = await send(PANEL, "/api/session", "POST", {
          "cf-connecting-ip": "1.2.3.4",
          "x-forwarded-for": "5.6.7.8",
          "x-real-ip": "9.9.9.9",
          "x-forwarded-proto": "http",
        });
        const seen = app(res);
        expect(seen.proto).toBe("https");
        expect(JSON.stringify(seen)).not.toMatch(/1\.2\.3\.4|5\.6\.7\.8|9\.9\.9\.9/);
        expect(seen.ip).toMatch(/^[0-9a-f.:]+$/);
        expect([seen.xff, seen.real]).toEqual([seen.ip, seen.ip]);
      });

      it("robots.txt disallows everything; every answer carries noindex and the security headers", async () => {
        const robots = await send(PANEL, "/robots.txt");
        expect(robots.status).toBe(200);
        expect(robots.body).toBe("User-agent: *\nDisallow: /");
        for (const path of ["/robots.txt", "/login", "/api/me"]) {
          const h = (await send(PANEL, path)).headers;
          expect([path, h["x-robots-tag"]]).toEqual([path, "noindex, nofollow"]);
          expect(h["strict-transport-security"]).toBe("max-age=31536000");
          expect(h["x-content-type-options"]).toBe("nosniff");
          expect(h["x-frame-options"]).toBe("DENY");
          expect(h["referrer-policy"]).toBe("no-referrer");
          expect(h["content-security-policy"]).toMatch(/frame-ancestors 'none'/);
        }
        // The app's own policy is kept; Caddy's deny-all one is only for answers without one.
        expect((await send(PANEL, "/login")).headers["content-security-policy"]).toBe(
          "default-src 'self'; frame-ancestors 'none'",
        );
        expect((await send(PANEL, "/robots.txt")).headers["content-security-policy"]).toBe(
          "default-src 'none'; frame-ancestors 'none'",
        );
      });

      it("bodies: 1 MiB everywhere, 9 MiB for photo uploads, with or without a stated length", async () => {
        const MiB = 1024 * 1024;
        const post = (path: string, size: number, chunked = false) =>
          send(
            PANEL,
            path,
            "POST",
            chunked ? { "transfer-encoding": "chunked" } : { "content-length": String(size) },
            Buffer.alloc(size),
          );
        expect((await post("/api/session", MiB)).status).toBe(200);
        expect((await post("/api/session", MiB + 1)).status).toBe(413);
        expect((await post("/login", MiB + 1)).status).toBe(413);
        expect((await post("/api/session", MiB + 1, true)).status).toBe(413);
        expect((await post("/api/admin/uploads", 9 * MiB)).status).toBe(200);
        expect((await post("/api/admin/uploads", 9 * MiB + 1)).status).toBe(413);
        expect((await post("/api/admin/uploads", 2 * MiB, true)).status).toBe(200);
      });

      it("admin.'s CMS stays behind Access, and the shop and api. never serve the panel", async () => {
        expect((await send(`admin.${DOMAIN}`, "/cms")).status).toBe(403);
        expect((await send(`admin.${DOMAIN}`, "/_next/static/x.js")).status).toBe(403);
        expect((await send(`api.${DOMAIN}`, "/login")).status).toBe(404);
      });
    });
});
