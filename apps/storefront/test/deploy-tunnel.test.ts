import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";

// Every test here starts shell programs, some of them several: on a busy machine one can take
// longer than Vitest's 5 s without anything being wrong (issue 2084).
vi.setConfig({ testTimeout: 30_000 });

// deploy.sh and the way in from the internet (issue 1846, infra/scripts/lib.sh):
// - check_tunnel, before anything changes: TUNNEL_NET is free on the server, and cloudflared's own
//   log says that every public hostname goes to Caddy.
// - check_outside, after the switch: rolls back only when the API answered from outside before it.

const scripts = new URL("../../../infra/scripts/", import.meta.url).pathname;
const deploy = readFileSync(join(scripts, "deploy.sh"), "utf8");
const dir = mkdtempSync(join(tmpdir(), "deploy-tunnel-"));
afterAll(() => rmSync(dir, { recursive: true }));

function bash(script: string, env: Record<string, string> = {}, input = "") {
  const res = spawnSync(
    "bash",
    ["-c", `set -euo pipefail\n. "$1/lib.sh"\n${script}`, "t", scripts],
    {
      encoding: "utf8",
      input,
      env: { PATH: `${dir}:${process.env.PATH}`, DOMAIN: "shop.test", ...env } as never,
    },
  );
  return { code: res.status, out: res.stdout.trim(), err: res.stderr.trim() };
}

const net = (used: string, TUNNEL_NET = "") =>
  bash("tunnel_net_problem shop_tunnel", { TUNNEL_NET }, used);

describe("tunnel_net_problem", () => {
  it("goes ahead with a free range, or its own network from an earlier deploy", () => {
    for (const used of [
      "",
      "bridge 172.17.0.0/16\nshop_default 172.18.0.0/16\nroute 10.0.0.0/24\nroute 10.213.84.8",
      "shop_tunnel 10.213.84.0/29\nroute 10.213.84.0/29",
      "ipv6 fd00:1::/64",
      "route 0.0.0.0/1\nroute 128.0.0.0/1",
    ]) {
      expect(net(used)).toEqual({ code: 0, out: "", err: "" });
    }
  });

  it("names TUNNEL_NET and who has the range", () => {
    for (const [used, by] of [
      ["other_tunnel 10.213.84.0/29", "other_tunnel (10.213.84.0/29)"],
      ["vpn 10.213.0.0/16", "vpn (10.213.0.0/16)"],
      ["bridge 172.17.0.0/16\nroute 10.213.84.4", "route (10.213.84.4/32)"],
    ] as const) {
      const res = net(used);
      expect(res.code).toBe(1);
      expect(res.out).toMatch(/^TUNNEL_NET=10\.213\.84: /);
      expect(res.out).toContain(by);
    }
    expect(net("route 10.0.0.0/8").code).toBe(1);
    expect(net("vpn 10.213.0.0/16", "10.214.1").code).toBe(0);
  });

  it("refuses a value that is not three numbers", () => {
    for (const value of ["10.213", "10.213.84.0", "10.213.256", "10.213.084", "net"]) {
      expect([value, net("", value).code]).toEqual([value, 1]);
    }
  });
});

// The line as cloudflared 2026.12.2 prints it (orchestrator.go).
const line = (services: string[], version = 1) => {
  const config = JSON.stringify({
    ingress: [
      ...services.map((service, i) => ({
        hostname: `h${i}.shop.test`,
        originRequest: {},
        service,
      })),
      { service: "http_status:404" },
    ],
    "warp-routing": { enabled: false },
  });
  return `2026-12-24T10:00:00Z INF Updated to new configuration config=${JSON.stringify(config)} version=${version}\n`;
};
const CADDY = "http://caddy:8080";

describe("check_tunnel (deploy.sh)", () => {
  // A `docker` and an `ip` on the PATH answer for the server.
  const check = (log: string, networks = "bridge 172.17.0.0/16", compose = "TUNNEL_NET") => {
    writeFileSync(join(dir, "log"), log);
    writeFileSync(join(dir, "networks"), `${networks}\n`);
    writeFileSync(join(dir, "compose"), compose);
    writeFileSync(
      join(dir, "docker"),
      `#!/usr/bin/env bash\ncase "$*" in "network ls"*) echo id ;; *inspect*) cat "${dir}/networks" ;; *) exit 9 ;; esac\n`,
      { mode: 0o755 },
    );
    writeFileSync(join(dir, "ip"), `#!/usr/bin/env bash\necho "default via 10.0.0.1"\n`, {
      mode: 0o755,
    });
    const fn = /^check_tunnel\(\) \{[\s\S]*?^\}$/m.exec(deploy)![0];
    return bash(
      `log() { echo "LOG $*"; }
      release_dir() { mkdir -p "${dir}/infra"; cp "${dir}/compose" "${dir}/infra/compose.prod.yaml"; echo "${dir}"; }
      compose() { [ "$*" = "v2 logs --no-log-prefix --no-color cloudflared" ] && [ -s "${dir}/log" ] && cat "${dir}/log"; }
      ${fn}
      check_tunnel v2; echo GO`,
      { COMPOSE_PROJECT_NAME: "shop" },
    );
  };

  it("goes ahead when every hostname goes to Caddy; the newest list counts", () => {
    const res = check(
      `INF Starting\n${line(["http://storefront:3000"])}${line([CADDY, CADDY], 2)}`,
    );
    expect(res).toMatchObject({ code: 0, err: "" });
    expect(res.out).toMatch(/^LOG {3}✔ every public hostname.*\nGO$/);
  });

  it("stops when one goes anywhere else, and says where", () => {
    const res = check(line([CADDY]) + line([CADDY, "http://storefront:3000", "ssh://host:22"], 2));
    expect(res.code).toBe(1);
    expect(res.out).toBe("");
    expect(res.err).toContain("http://storefront:3000, ssh://host:22.");
    expect(res.err).toContain("Public hostnames");
  });

  it("stops when panel. (the new admin, issue 2308) goes straight to its container", () => {
    const res = check(line([CADDY, CADDY, "http://admin:3100"]));
    expect(res.code).toBe(1);
    expect(res.err).toContain("http://admin:3100.");
  });

  it("only warns, and names the check by hand, when the log has no list or there is none", () => {
    for (const log of [
      "INF Registered tunnel connection\n",
      "",
      line([]), // only the final 404 rule: no hostname yet
      // A target that cannot be read, alone or next to one that can.
      line([CADDY]).replace(`:\\"${CADDY}`, `  :  \\"${CADDY}`),
      line([CADDY, CADDY]).replace(`:\\"${CADDY}`, `  :  \\"${CADDY}`),
    ]) {
      const res = check(log);
      expect(res).toMatchObject({ code: 0, err: "" });
      expect(res.out).toMatch(/MANUAL CHECK NEEDED[\s\S]*Public hostnames[\s\S]*\nGO$/);
    }
  });

  it("stops when the range is taken", () => {
    const res = check(line([CADDY]), "staging_tunnel 10.213.84.0/29");
    expect([res.code, res.out]).toEqual([1, ""]);
    expect(res.err).toMatch(/^✖ TUNNEL_NET=10\.213\.84: .*staging_tunnel/);
  });

  it("asks nothing for an older release without that network", () => {
    const res = check(line(["http://storefront:3000"]), "x 10.213.84.0/29", "services:");
    expect(res).toEqual({ code: 0, out: "GO", err: "" });
  });

  it("runs before the backup and the migrations", () => {
    const at = (text: string) => {
      expect(deploy.split(text)).toHaveLength(2);
      return deploy.indexOf(text);
    };
    const order = [
      '\ncheck_tunnel "$VERSION"\n',
      "\n  take_backup\n",
      "medusa-server medusa db:migrate 2>&1 | tee",
      "\noutside_before=$(outside_status)\n",
      '\ncompose "$VERSION" up -d --wait --wait-timeout 300 --remove-orphans',
      '\nsmoke_test "$VERSION" || rollback',
      '\ncheck_outside "$outside_before" || rollback',
      '\nwarm_up "$VERSION"\n',
      '\n  echo "$VERSION" > "$ENV_DIR/current-release"',
    ].map(at);
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });
});

describe("check_outside (deploy.sh, after the switch)", () => {
  // `answers`: what curl prints, one a try, the last one from then on. sleep only moves the clock.
  const check = (before: string, answers: string) => {
    writeFileSync(join(dir, "tries"), "");
    const res = bash(
      `log() { echo "LOG $*"; }
      sleep() { SECONDS=$((SECONDS + $1)); }
      curl() {
        echo "\${*: -1}" >> "${dir}/tries"
        local all=(${answers}) n
        n=$(wc -l < "${dir}/tries")
        [ "$n" -le "\${#all[@]}" ] || n=\${#all[@]}
        printf '%s' "\${all[n - 1]}"
        [ "\${all[n - 1]}" != 000 ]
      }
      check_outside ${before} && echo KEEP || echo ROLLBACK`,
    );
    expect(res.err).toBe("");
    const tries = readFileSync(join(dir, "tries"), "utf8").trim().split("\n");
    expect(new Set(tries)).toEqual(new Set(["https://api.shop.test/health"]));
    return { tries: tries.length, last: res.out.split("\n").at(-1), out: res.out };
  };

  it("keeps the release once the API answers, also after some tries", () => {
    expect(check("200", "200")).toMatchObject({ tries: 1, last: "KEEP" });
    expect(check("200", "000 530 502 200")).toMatchObject({ tries: 4, last: "KEEP" });
    expect(check("000", "200")).toMatchObject({ tries: 1, last: "KEEP" });
  });

  it("rolls back when it answered 200 before and 404 or 5xx a minute after", () => {
    for (const after of ["404", "502", "530"]) {
      const res = check("200", after);
      expect([after, res.last]).toEqual([after, "ROLLBACK"]);
      expect(res.tries).toBeGreaterThanOrEqual(12);
      expect(res.out).toContain(`${after} from outside`);
    }
  });

  it("keeps the release and warns when the last answer says nothing about it", () => {
    for (const after of ["000", "403", "429", "302", "530 000"]) {
      const res = check("200", after);
      expect([after, res.last]).toEqual([after, "KEEP"]);
      expect(res.out).toContain("MANUAL CHECK NEEDED");
    }
  });

  it("only warns when it did not answer before either", () => {
    for (const before of ["000", "403", "530", "302"]) {
      const res = check(before, before);
      expect([before, res.last]).toEqual([before, "KEEP"]);
      expect(res.out).toContain("MANUAL CHECK NEEDED");
      expect(res.out).toContain(`(${before} before this release)`);
    }
  });
});
