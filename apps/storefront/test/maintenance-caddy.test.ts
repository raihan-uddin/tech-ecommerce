import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { request } from "node:http";
import { createServer } from "node:net";
import { join } from "node:path";
import { maskAddress } from "@technova/clients/private-paths";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { canRunCaddy } from "./docker";

// Runs the real pinned Caddy image against infra/caddy/Caddyfile with MAINTENANCE=on, so the
// 503 page, the 503 page for forms and the staff bypass are checked as production serves them.
// Skipped where Docker is not available, except in CI (./docker.ts).

const root = new URL("../../../", import.meta.url).pathname;
const image = /image:\s*(caddy:\S+)/.exec(
  readFileSync(join(root, "infra/compose.prod.yaml"), "utf8"),
)?.[1];
const canRun = canRunCaddy(image);

const SECRET = "test-bypass-secret-0000";
const name = `caddy-maint-test-${process.pid}`;
let port = 0;
/** Answers the running container has given: each one gets a line in its access log. */
let answered = 0;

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
          answered++;
          res.resume();
          // "close", not "end": an answer cut short by the upstream never ends.
          res.on("error", reject);
          res.on("close", () => resolve({ status: res.statusCode ?? 0, headers: res.headers }));
        },
      );
      req.on("error", reject);
      req.end();
    },
  );
}

function start(env: string[], dockerArgs: string[] = []) {
  port = 0;
  answered = 0;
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
      ...dockerArgs,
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

/**
 * The container's log once it is complete. Caddy writes a request's access line last, after its
 * answer and its error and proxy lines, so the log is read until every answer has one. `text` is
 * waited for as well: a line of a request that got no answer.
 */
async function logLines(text = "") {
  for (const end = Date.now() + 10_000; ;) {
    const logs = spawnSync("docker", ["logs", name], { encoding: "utf8" });
    const lines = (logs.stdout + logs.stderr).split("\n");
    const access = lines.filter((l) => l.includes('"logger":"http.log.access'));
    const complete = access.length >= answered;
    if (complete && lines.some((l) => l.includes(text))) return lines;
    if (Date.now() > end)
      throw new Error(
        complete
          ? `Caddy's log has every access line, but no line with ${text}`
          : `Caddy's log is incomplete: ${access.length} access lines for ${answered} answers`,
      );
    await new Promise((r) => setTimeout(r, 100));
  }
}

/**
 * Starts a stand-in storefront on :3000 in the container with `caddy respond`, and returns how to
 * stop it. Not `nc`: that sends its answer as soon as Caddy connects, and when it arrives before
 * Caddy has written its request, Go drops the connection ("readLoopPeekFailLocked") and the
 * request is a 502 of its own.
 */
function startUpstream(headers: string[], body: string, status = 200) {
  const flags = headers.flatMap((h) => ["--header", h]);
  const code = ["--status", String(status)];
  const respond = ["caddy", "respond", "--listen", ":3000", ...code, ...flags, "--body", body];
  execFileSync("docker", ["exec", "-d", name, ...respond]);
  waitForPort("listen");
  return () => {
    execFileSync("docker", ["exec", name, "pkill", "-f", "caddy respond"]);
    waitForPort("be free");
  };
}

/** Waits for the container's socket table: 0BB8 is port 3000, state 0A is LISTEN. */
function waitForPort(state: "listen" | "be free") {
  const listening = 'grep -q ":0BB8 [0-9A-F]*:0000 0A" /proc/net/tcp /proc/net/tcp6';
  const loop = `${state === "listen" ? "until" : "while"} ${listening}; do sleep 0.1; done`;
  try {
    execFileSync("docker", ["exec", name, "sh", "-c", loop], { timeout: 10_000 });
  } catch (cause) {
    throw new Error(`:3000 in the container does not ${state} after 10 s`, { cause });
  }
}

describe.skipIf(!canRun)("maintenance mode in Caddy", () => {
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
      // Only the accepted requests (302): a refused spelling above is logged as it was sent.
      const accepted = (await logLines()).filter((l) => l.includes('"status":302'));
      expect(accepted.length).toBeGreaterThanOrEqual(3);
      for (const line of accepted) {
        expect(line).toContain('"uri":"/_staff/…"');
        expect(line).not.toContain(SECRET.slice(1));
      }
    }, 30_000);
  });

  // Issue 1613. A bypass link opened when the page is off (after the window, secret not yet
  // cleared) is passed on to the storefront like any path; when the storefront fails, Caddy
  // writes lines outside the access log, which carry the request too.
  describe("with the page off and a storefront that fails", () => {
    // "storefront" resolves to the container itself: nothing listens on :3000 (502) until a
    // test starts an upstream there.
    beforeAll(
      () =>
        start(
          ["MAINTENANCE=off", `MAINTENANCE_BYPASS=${SECRET}`],
          ["--add-host", "storefront:127.0.0.1"],
        ),
      60_000,
    );
    afterAll(stop);

    it("masks the link, its Referer and a query string on the error and proxy lines", async () => {
      const referer = `https://shop.test/_staff/${SECRET}`;
      const cookie = `maint_bypass=${SECRET}`;
      expect((await send("GET", `/_staff/${SECRET}?x=1`, { referer, cookie })).status).toBe(502);
      expect((await send("GET", "/account/reset?token=reset-token-1", { referer })).status).toBe(
        502,
      );
      // Promises 100 bytes, sends 7 and closes.
      const stopUpstream = startUpstream(["Content-Length: 100"], "partial");
      await send("GET", `/_staff/${SECRET}`, { referer }).catch(() => undefined);
      stopUpstream(); // the next test needs a storefront that is down

      const lines = await logLines('"logger":"http.handlers.reverse_proxy');
      const from = (logger: string) => lines.filter((l) => l.includes(`"logger":"${logger}`));
      const errors = from("http.log.error");
      const proxy = from("http.handlers.reverse_proxy");
      // One error line per 502 (the start-up probe of / is the third), one proxy warning.
      expect(errors.filter((l) => l.includes('"uri":"/_staff/…"'))).toHaveLength(1);
      expect(errors.filter((l) => l.includes('"uri":"/account/reset?…"'))).toHaveLength(1);
      expect(errors.length).toBeGreaterThanOrEqual(2);
      expect(proxy).toHaveLength(1);
      expect(proxy[0]).toContain('"uri":"/_staff/…"');
      // Still useful for debugging: what failed, on which host, how long it took.
      for (const line of errors) {
        expect(line).toContain('"host":"shop.test"');
        expect(line).toContain('"status":502');
        expect(line).toMatch(/"msg":"dial tcp[^"]+","/);
        expect(line).toMatch(/"duration":[\d.e-]+/);
      }
      // No line of any logger has the secret or the token.
      for (const line of lines) {
        expect(line).not.toContain(SECRET.slice(1));
        expect(line).not.toContain("reset-token-1");
      }
    }, 30_000);

    // A shared quotation (/b/{code}, /bn/b/{code}) opens for whoever has its code.
    it("masks a shared quotation's code on the access, error and proxy lines", async () => {
      for (const path of ["/b/Share-Code_1", "/bn/b/Share-Code_1?x=1", "/b/Share-Code_1/print"])
        expect([path, (await send("GET", path)).status]).toEqual([path, 502]);
      // Not a share link: logged as sent.
      expect((await send("GET", "/brand/Share-Brand_1")).status).toBe(502);

      const lines = await logLines();
      for (const logger of ["http.log.access", "http.log.error"]) {
        const from = lines.filter((l) => l.includes(`"logger":"${logger}`));
        expect([logger, from.filter((l) => l.includes('"uri":"/b/…"')).length]).toEqual([
          logger,
          2,
        ]);
        expect([logger, from.filter((l) => l.includes('"uri":"/bn/b/…"')).length]).toEqual([
          logger,
          1,
        ]);
        expect(from.some((l) => l.includes('"uri":"/brand/Share-Brand_1"'))).toBe(true);
      }
      for (const line of lines) expect(line).not.toContain("Share-Code_1");
    }, 30_000);

    // The stop link of review and alert emails (issue 1738): mail apps post to the shop's host, and
    // the Store route behind it is closed on api. 502 = handed on to the app (none runs here).
    it("lets the one-click unsubscribe through, closes the Store route, masks the token", async () => {
      const token = "s.salert_1.Stop-Token_1";
      for (const method of ["POST", "GET"])
        expect((await send(method, `/api/email-opt-out?token=${token}`)).status).toBe(502);
      expect((await send("POST", "/api/email-opt-out/x")).status).toBe(404);
      const host = "api.shop.test";
      for (const path of [
        "/store/email-opt-out",
        "/store/email-opt-out/",
        "/store/Email-Opt-Out",
        "/store/email%2Dopt-out",
        "//store/email-opt-out",
      ])
        expect([path, (await send("POST", path, { host })).status]).toEqual([path, 404]);
      expect((await send("POST", "/store/email-opt-outs", { host })).status).toBe(502);

      const lines = await logLines('"uri":"/api/email-opt-out?…"');
      for (const logger of ["http.log.access", "http.log.error"])
        expect(
          lines.filter(
            (l) => l.includes(`"logger":"${logger}`) && l.includes('"uri":"/api/email-opt-out?…"'),
          ),
        ).toHaveLength(2);
      for (const line of lines) expect(line).not.toContain("Stop-Token_1");
    }, 30_000);

    it("has no search path on the API host", async () => {
      const host = "api.shop.test";
      for (const path of ["/multi-search", "/indexes/products/search", "/indexes", "/keys"])
        for (const method of ["GET", "POST", "OPTIONS"])
          expect([method, path, (await send(method, path, { host })).status]).toEqual([
            method,
            path,
            404,
          ]);
      expect((await send("GET", "/store/products", { host })).status).toBe(502); // handed on
    }, 30_000);

    // Run against a stand-in storefront that sends what Next.js sends (internal headers) next to
    // what the browser, Cloudflare and crawlers need.
    it("strips internal response headers, and nothing else", async () => {
      const stopUpstream = startUpstream(
        [
          "Cache-Control: public, s-maxage=60",
          "CDN-Cache-Control: max-age=60",
          "Vary: RSC",
          "ETag: abc",
          "X-Robots-Tag: noindex",
          "Content-Security-Policy: default-src 'self'",
          "X-Powered-By: Next.js",
          "Via: 1.1 upstream",
          "X-Middleware-Rewrite: /en/x",
          "X-Nextjs-Cache: HIT",
          "X-Nextjs-Stale-Time: 300",
          "X-Nextjs-Prerender: 1",
        ],
        "ok",
      );
      const get = (headers: Record<string, string> = {}) => send("GET", "/some/page", headers);
      const internal = ["via", "server", "x-powered-by", "x-middleware-rewrite", "x-nextjs-cache"];

      const page = await get();
      expect(page.status).toBe(200);
      for (const h of [...internal, "x-nextjs-stale-time", "x-nextjs-prerender"])
        expect([h, page.headers[h]]).toEqual([h, undefined]);
      expect(page.headers).toMatchObject({
        "cache-control": "public, s-maxage=60",
        "cdn-cache-control": "max-age=60",
        etag: "abc",
        "x-robots-tag": "noindex",
        "content-security-policy": "default-src 'self'",
        "strict-transport-security": "max-age=31536000",
      });
      expect(String(page.headers.vary)).toContain("RSC");

      // Next's router in the browser reads these two on its own requests: kept there.
      const own: Record<string, string>[] = [{ rsc: "1" }, { "next-action": "abc" }];
      for (const headers of own) {
        const res = await get(headers);
        expect(res.status).toBe(200);
        for (const h of internal) expect([h, res.headers[h]]).toEqual([h, undefined]);
        expect(res.headers).toMatchObject({
          "x-nextjs-stale-time": "300",
          "x-nextjs-prerender": "1",
        });
      }
      stopUpstream();
    }, 30_000);

    // Issue 1098: Cloudflare reads this header instead of Cache-Control, and the shop sets it
    // before it has rendered the page.
    it("keeps the stale-at-the-edge header on a shareable page only", async () => {
      const edge = "public, max-age=60, stale-while-revalidate=300";
      const answer = async (cacheControl: string, status = 200, headers = {}) => {
        const stopUpstream = startUpstream(
          [`Cache-Control: ${cacheControl}`, `Cloudflare-CDN-Cache-Control: ${edge}`],
          "ok",
          status,
        );
        const res = await send("GET", "/some/page", headers);
        stopUpstream();
        // No cache keeps an error page (issue 1940).
        const kept = status >= 500 ? "no-store" : cacheControl;
        expect([res.status, res.headers["cache-control"]]).toEqual([status, kept]);
        return res.headers["cloudflare-cdn-cache-control"];
      };
      const shared = "public, s-maxage=60";
      expect(await answer(shared)).toBe(edge);
      expect(await answer("s-maxage=60, stale-while-revalidate=31535940")).toBe(edge);
      expect(await answer("private, no-cache, no-store, max-age=0")).toBeUndefined();
      expect(await answer("no-store")).toBeUndefined();
      for (const status of [308, 404, 500, 503])
        expect([status, await answer(shared, status)]).toEqual([status, undefined]);
      expect(await answer(shared, 200, { rsc: "1" })).toBeUndefined();
    }, 60_000);
  });
});

describe("maintenance bypass in the repo files", () => {
  // The access log (shop block) and the default logger (global options: error and proxy lines)
  // must mask the same way; the bypass matcher refuses what the mask would miss (issue 1582).
  it("masks the uri the same way on the access log and on every other line", () => {
    const caddyfile = readFileSync(join(root, "infra/caddy/Caddyfile"), "utf8");
    const masks = caddyfile.match(/^\s*request>uri regexp .*$/gm)?.map((l) => l.trim());
    expect(masks).toEqual(
      Array(2).fill(
        "request>uri regexp (?i)(\\?|^/_staff/|^(/[a-z]{2})?/b/|^/store/(builder/(cctv/)?share|carts)/).*$ ${1}…",
      ),
    );
    const global = /^\{\n[\s\S]*?\n\}\n/.exec(caddyfile.replace(/^(#.*\n)+/, ""))?.[0] ?? "";
    expect(global).toMatch(/\tlog \{\n\t\tformat filter \{\n\t\t\trequest>uri regexp /);
    expect(global).toContain("request>headers>Referer delete");
    expect(caddyfile).toContain('{http.request.orig_uri}.startsWith("/_staff/")');
  });

  // The backend's request log and the storefront's error texts use the shared list instead.
  it("hides the same addresses as packages/clients/src/private-paths.ts", () => {
    const caddyfile = readFileSync(join(root, "infra/caddy/Caddyfile"), "utf8");
    const rules = [...caddyfile.matchAll(/request>uri regexp \(\?i\)(\S+) /g)].map(
      (m) => new RegExp(m[1]!, "i"),
    );
    expect(rules).toHaveLength(2);
    const secret = "Code_1";
    const hidden = [
      `/b/${secret}`,
      `/bn/b/${secret}`,
      `/en/b/${secret}`,
      `/B/${secret}`,
      `/BN/b/${secret}?x=1`,
      `/store/builder/cctv/share/${secret}`,
      `/store/builder/share/${secret}`,
      `/Store/builder/cctv/share/${secret}?locale=bn`,
      `/store/carts/${secret}/line-items`,
      `/cart?token=${secret}`,
    ];
    const shown = [`/brand/${secret}`, `/x/y/b/${secret}`, `/store/orders/${secret}`, "/b"];
    for (const mask of [...rules.map((r) => (uri: string) => uri.replace(r, "$1…")), maskAddress]) {
      expect(hidden.map(mask).filter((uri) => uri.includes(secret))).toEqual([]);
      expect(shown.map(mask)).toEqual(shown);
    }
  });

  it("never commits a secret: the env example leaves it empty", () => {
    const env = readFileSync(join(root, "infra/production.env.example"), "utf8");
    expect(/^MAINTENANCE_BYPASS=$/m.test(env)).toBe(true);
  });
});
