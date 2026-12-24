import { spawnSync } from "node:child_process";

/**
 * Whether the tests that run the real pinned Caddy image can run. Without Docker they are skipped
 * on a developer's machine, but fail in CI: a silent skip there would leave the routing, access
 * and log-masking checks undone behind a green run.
 */
export function canRunCaddy(image: string | undefined, ci = Boolean(process.env.CI)): boolean {
  if (!image) throw new Error("no pinned caddy image found in infra/compose.prod.yaml");
  if (spawnSync("docker", ["info"], { stdio: "ignore" }).status === 0) return true;
  if (ci) throw new Error("Docker is not available, and the Caddy tests must not be skipped in CI");
  return false;
}
