import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { request } from "node:http";
import { createServer } from "node:net";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// Runs the real pinned Caddy image against infra/caddy/Caddyfile with MAINTENANCE=on, so the
// 503 page, the 503 page for forms and the staff bypass are checked as production serves them.
// Skipped where Docker is not available.

const root = new URL("../../../", import.meta.url).pathname;
const image = /image:\s*(caddy:\S+)/.exec(
  readFileSync(join(root, "infra/compose.prod.yaml"), "utf8"),
)?.[1];
const hasDocker = spawnSync("docker", ["info"], { stdio: "ignore" }).status === 0;

const SECRET = "test-bypass-secret-0000";
const name = `caddy-maint-test-${process.pid}`;
let port = 0;

function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const srv = createServer().listen(0, "127.0.0.1", () => {
      const p = (srv.address() as { port: number }).port;
      srv.close(() => resolve(p));
    });
  });
}

function send(method: string, path: string, headers: Record<string, string> = {}) {
  return new Promise<{ status: number; headers: Record<string, string | string[] | undefined> }>(
    (resolve, reject) => {
      const req = request(
        { host: "127.0.0.1", port, method, path, headers: { host: "shop.test", ...headers } },
        (res) => {
          res.resume();
          res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers }));
        },
      );
      req.on("error", reject);
      req.end();
    },
  );
}

function start(env: string[]) {
  port = 0;
  return freePort().then(async (p) => {
    port = p;
    execFileSync("docker", [
      "run",
      "-d",
      "--rm",
      "--name",
      name,
      "-p",
      `127.0.0.1:${p}:8080`,
      "-e",
      "DOMAIN=shop.test",
      ...env.flatMap((e) => ["-e", e]),
      "-v",
      `${join(root, "infra/caddy/Caddyfile")}:/etc/caddy/Caddyfile:ro`,
      "-v",
      `${join(root, "infra/caddy/maintenance.html")}:/etc/caddy/maintenance.html:ro`,
      image!,
    ]);
    for (let i = 0; i < 50; i++) {
      try {
        await send("GET", "/");
        return;
      } catch {
        await new Promise((r) => setTimeout(r, 200));
      }
    }
    throw new Error("Caddy did not start");
  });
}

const stop = () => spawnSync("docker", ["rm", "-f", name], { stdio: "ignore" });

describe.skipIf(!hasDocker || !image)("maintenance mode in Caddy", () => {
  describe("without a bypass secret", () => {
    beforeAll(() => start(["MAINTENANCE=on"]), 60_000);
    afterAll(stop);

    it("answers 503 with Retry-After and no-store", async () => {
      const res = await send("GET", "/some/page");
      expect(res.status).toBe(503);
      expect(res.headers["retry-after"]).toBe("600");
      expect(res.headers["cache-control"]).toBe("no-store");
    });

    it("answers a form POST with the same 503 page", async () => {
      for (const method of ["POST", "PUT", "DELETE"])
        expect([method, (await send(method, "/checkout")).status]).toEqual([method, 503]);
    });

    it("has no bypass: the bypass path and an empty cookie both stay on the page", async () => {
      expect((await send("GET", "/_staff/")).status).toBe(503);
      expect((await send("GET", "/", { cookie: "maint_bypass=" })).status).toBe(503);
    });
  });

  describe("with a bypass secret", () => {
    beforeAll(() => start(["MAINTENANCE=on", `MAINTENANCE_BYPASS=${SECRET}`]), 60_000);
    afterAll(stop);

    it("shows the page to visitors with no cookie or a wrong one", async () => {
      expect((await send("GET", "/")).status).toBe(503);
      expect((await send("GET", "/", { cookie: "maint_bypass=wrong" })).status).toBe(503);
      expect((await send("GET", "/_staff/wrong")).status).toBe(503);
    });

    it("sets an HttpOnly, Secure cookie on the secret path and redirects to /", async () => {
      const res = await send("GET", `/_staff/${SECRET}`);
      expect(res.status).toBe(302);
      expect(res.headers.location).toBe("/");
      const cookie = String(res.headers["set-cookie"]);
      expect(cookie).toContain(`maint_bypass=${SECRET}`);
      expect(cookie).toMatch(/HttpOnly/);
      expect(cookie).toMatch(/Secure/);
    });

    it("passes a request with the cookie on to the storefront (502 here: none is running)", async () => {
      expect((await send("GET", "/", { cookie: `maint_bypass=${SECRET}` })).status).toBe(502);
    });

    // The access log masks the raw path after /_staff/ while the matcher compares the decoded
    // one, so a link is only accepted when its prefix is spelled literally (issue 1582).
    it("refuses a link whose /_staff/ prefix is percent-encoded", async () => {
      for (const path of [
        `/%5Fstaff/${SECRET}`,
        `/%5fstaff/${SECRET}`,
        `/_%73taff/${SECRET}`,
        `/_staff%2F${SECRET}`,
      ]) {
        const res = await send("GET", path);
        expect([path, res.status]).toEqual([path, 503]);
        expect(res.headers["set-cookie"]).toBeUndefined();
      }
    });

    it("never writes the secret to the log for a link it accepts", async () => {
      for (const path of [
        `/_staff/${SECRET}`,
        `/_staff/${SECRET}?x=1`,
        `/_staff/%74${SECRET.slice(1)}`,
      ])
        expect([path, (await send("GET", path)).status]).toEqual([path, 302]);
      await new Promise((r) => setTimeout(r, 500));
      const logs = spawnSync("docker", ["logs", name], { encoding: "utf8" });
      // Only the accepted requests (302): a refused spelling above is logged as it was sent.
      const accepted = (logs.stdout + logs.stderr)
        .split("\n")
        .filter((l) => l.includes('"status":302'));
      expect(accepted.length).toBeGreaterThanOrEqual(3);
      for (const line of accepted) {
        expect(line).toContain('"uri":"/_staff/…"');
        expect(line).not.toContain(SECRET.slice(1));
      }
    });
  });
});

describe("maintenance bypass in the repo files", () => {
  it("never commits a secret: the env example leaves it empty", () => {
    const env = readFileSync(join(root, "infra/production.env.example"), "utf8");
    expect(/^MAINTENANCE_BYPASS=$/m.test(env)).toBe(true);
  });
});
