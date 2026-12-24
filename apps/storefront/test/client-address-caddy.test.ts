import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { canRunCaddy } from "./docker";

// The visitor's address (issue 1846), in the real pinned Caddy image: taken from Cloudflare's
// CF-Connecting-IP on requests from cloudflared, and the caller's own address on any other.
// Skipped where Docker is not available, except in CI (./docker.ts).

const root = new URL("../../../", import.meta.url).pathname;
const compose = readFileSync(join(root, "infra/compose.prod.yaml"), "utf8");
const image = /image:\s*(caddy:\S+)/.exec(compose)?.[1];
const canRun = canRunCaddy(image);

const name = `caddy-client-test-${process.pid}`;
const TUNNEL = `${name}-tunnel`;
const OTHER = `${name}-other`;
const VISITOR = "203.0.113.7";
/** What each stand-in upstream answers: the address headers it was sent. */
const ECHO = ["CF-Connecting-IP", "X-Real-IP", "X-Forwarded-For", "X-Forwarded-Host"]
  .map((h) => `{http.request.header.${h}}`)
  .join("|");

const docker = (...args: string[]) =>
  execFileSync("docker", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const address = (container: string) =>
  docker(
    ...["inspect", "-f", "{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}", container],
  );

/** The upstream's answer to a request `from` a container, with headers a caller could send. */
const ask = (from: string, host: string, path: string, url = `http://${name}:8080`) =>
  docker(
    ...["exec", from, "wget", "-qO-", "-T", "5", "--header", `Host: ${host}`],
    ...["--header", `CF-Connecting-IP: ${VISITOR}`, "--header", "X-Real-IP: 198.51.100.1"],
    ...["--header", "X-Forwarded-For: 198.51.100.2", "--header", "X-Forwarded-Host: other.test"],
    `${url}${path}`,
  );

/** The part of the compose file under `  <key>:`, up to the next key at that level. */
const block = (key: string) => {
  const from = compose.slice(compose.indexOf(`\n  ${key}:\n`) + 1);
  return from.slice(0, from.search(/\n(\n| {2}\S)/));
};

it("compose gives cloudflared the address Caddy is told, on a network they share alone", () => {
  const net = "${TUNNEL_NET:-10.213.84}";
  expect(block("caddy")).toContain(`CLOUDFLARED_IP: ${net}.2\n`);
  expect(block("caddy")).toMatch(/networks:\n {6}default:\n {6}cms:\n {6}tunnel:\n/);
  expect(block("cloudflared")).toContain(
    `    networks:\n      tunnel:\n        ipv4_address: ${net}.2\n`,
  );
  expect(compose.match(/^ {6}tunnel:$/gm)).toHaveLength(2);
});

describe.skipIf(!canRun)("the visitor's address behind Caddy", () => {
  const hosts = [
    ["the shop", "shop.test", "/"],
    ["the public API", "api.shop.test", "/health"],
    ["the admin", "admin.shop.test", "/app"],
  ] as const;

  beforeAll(async () => {
    docker("network", "create", name);
    for (const caller of [TUNNEL, OTHER])
      docker(...["run", "-d", "--rm", "--name", caller, "--network", name, image!, "sleep", "600"]);
    docker(
      ...["run", "-d", "--rm", "--name", name, "--network", name],
      ...["-e", "DOMAIN=shop.test", "-e", "ADMIN_ACCESS=off"],
      ...["-e", `CLOUDFLARED_IP=${address(TUNNEL)}`],
      ...["--add-host", "storefront:127.0.0.1", "--add-host", "medusa-server:127.0.0.1"],
      ...["-v", `${join(root, "infra/caddy/Caddyfile")}:/etc/caddy/Caddyfile:ro`],
      image!,
    );
    for (const port of [3000, 9000])
      docker(
        ...["exec", "-d", name, "caddy", "respond", "--listen", `:${port}`],
        ...["--status", "200", "--body", ECHO],
      );
    for (let i = 0; ; i++) {
      try {
        for (const [, host, path] of hosts) ask(OTHER, host, path);
        return;
      } catch (err) {
        if (i === 50) throw err;
        await new Promise((r) => setTimeout(r, 200));
      }
    }
  }, 60_000);
  afterAll(() => {
    spawnSync("docker", ["rm", "-f", name, TUNNEL, OTHER], { stdio: "ignore" });
    spawnSync("docker", ["network", "rm", name], { stdio: "ignore" });
  });

  it.each(hosts)("%s sees Cloudflare's address for a request from cloudflared", (_, host, path) => {
    expect(ask(TUNNEL, host, path)).toBe([VISITOR, VISITOR, VISITOR, host].join("|"));
  });

  it.each(hosts)("%s sees the caller's own address for any other request", (_, host, path) => {
    const own = address(OTHER);
    expect(ask(OTHER, host, path)).toBe([own, own, own, host].join("|"));
  });

  it("a check from inside the Caddy container counts with its own address", () => {
    expect(ask(name, "shop.test", "/", "http://127.0.0.1:8080")).toBe(
      "127.0.0.1|127.0.0.1|127.0.0.1|shop.test",
    );
  });
});
