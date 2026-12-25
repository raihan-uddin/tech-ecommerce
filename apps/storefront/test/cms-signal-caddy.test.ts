import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { request } from "node:http";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { canRunCaddy } from "./docker";

// Caddy's internal port 8081 (issue 586) in the real pinned image: only the CMS's signal to the
// shop passes. Skipped where Docker is not available, except in CI (./docker.ts).

const root = new URL("../../../", import.meta.url).pathname;
const compose = readFileSync(join(root, "infra/compose.prod.yaml"), "utf8");
const image = /image:\s*(caddy:\S+)/.exec(compose)?.[1];
const canRun = canRunCaddy(image);
const name = `caddy-signal-test-${process.pid}`;
const PATH = "/api/revalidate";
const SIGNATURE = "sha256=signature-for-the-log-test";
let port = 0;

function send(method: string, path: string, headers: Record<string, string> = {}, body = "{}") {
  return new Promise<number>((resolve, reject) => {
    const length = method === "POST" ? { "content-length": String(Buffer.byteLength(body)) } : {};
    const req = request(
      {
        host: "127.0.0.1",
        port,
        method,
        path,
        headers: { host: "caddy:8081", "x-revalidate-signature": SIGNATURE, ...length, ...headers },
      },
      (res) => {
        res.resume();
        res.on("error", reject);
        res.on("close", () => resolve(res.statusCode ?? 0));
      },
    );
    req.on("error", reject);
    req.end(method === "POST" ? body : undefined);
  });
}

it("no port of Caddy is published, 8081 included", () => {
  const caddy = compose.slice(compose.indexOf("\n  caddy:\n"));
  const service = caddy.slice(0, caddy.search(/\n {2}\S(?!addy:)/));
  expect(service).toContain("image: caddy:");
  expect(service).not.toMatch(/^\s+ports:/m);
});

describe.skipIf(!canRun)("Caddy's internal port for the CMS signal", () => {
  beforeAll(async () => {
    execFileSync("docker", [
      ...["run", "-d", "--rm", "--name", name, "-p", "127.0.0.1::8081"],
      ...["-e", "DOMAIN=shop.test", "-e", "MAINTENANCE=on"],
      ...["--add-host", "storefront:127.0.0.1"],
      ...["-v", `${join(root, "infra/caddy/Caddyfile")}:/etc/caddy/Caddyfile:ro`],
      image!,
    ]);
    const address = execFileSync("docker", ["port", name, "8081"], { encoding: "utf8" });
    port = Number(/:(\d+)\s*$/m.exec(address)![1]);
    for (let i = 0; ; i++) {
      try {
        await send("GET", "/");
        return;
      } catch (err) {
        if (i === 50) throw err;
        await new Promise((r) => setTimeout(r, 200));
      }
    }
  }, 60_000);
  afterAll(() => void spawnSync("docker", ["rm", "-f", name], { stdio: "ignore" }));

  it("hands on the signal (502: no shop runs here), and never logs its signature", async () => {
    expect(await send("POST", PATH)).toBe(502);
    let log = "";
    for (let i = 0; i < 50 && !log.includes(PATH); i++) {
      await new Promise((r) => setTimeout(r, 100));
      const logs = spawnSync("docker", ["logs", name], { encoding: "utf8" });
      log = logs.stdout + logs.stderr;
    }
    expect(log).toContain(PATH);
    expect(log).not.toContain("signature-for-the-log-test");
  }, 20_000);

  it("answers 404 to everything else", async () => {
    const refused: [string, string, Record<string, string>?][] = [
      ["GET", PATH],
      ["PUT", PATH],
      ["POST", "/"],
      ["POST", "/api"],
      ["POST", `${PATH}/`],
      ["POST", `${PATH}?x=1`],
      ["POST", "/API/revalidate"],
      ["POST", "//api/revalidate"],
      ["POST", "/api/%72evalidate"],
      ["POST", "/api/cart/summary"],
      // Came through Cloudflare: a tunnel hostname pointed here by mistake.
      ["POST", PATH, { "cf-ray": "8f00000000000000-DAC" }],
      ["POST", PATH, { "cf-connecting-ip": "192.0.2.1" }],
      ["POST", PATH, { host: "shop.test" }],
      ["POST", PATH, { host: "caddy" }],
      ["POST", PATH, { host: "caddy:8080" }],
      ["POST", PATH, { host: "storefront:3000" }],
    ];
    for (const [method, path, headers] of refused)
      expect([method, path, headers, await send(method, path, headers)]).toEqual([
        method,
        path,
        headers,
        404,
      ]);
  });

  it("passes a small body to the shop and stops one over 16 KB", async () => {
    execFileSync("docker", [
      ...["exec", "-d", name],
      ...["caddy", "respond", "--listen", ":3000", "--status", "200"],
    ]);
    let status = 502;
    for (let i = 0; i < 50 && status === 502; i++) {
      await new Promise((r) => setTimeout(r, 100));
      status = await send("POST", PATH);
    }
    expect(status).toBe(200);
    expect(await send("POST", PATH, {}, "x".repeat(17 * 1024))).not.toBe(200);
  }, 20_000);
});
