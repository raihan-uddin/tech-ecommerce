import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** Shared by the setup and the specs: who the seed (seed-staff.cts) created, and where. */
const here = path.dirname(fileURLToPath(import.meta.url));
const matrix = JSON.parse(
  readFileSync(path.join(here, "../../packages/permissions/default-matrix.json"), "utf8"),
) as { roles: Record<string, unknown> };

/** Every default role; the seed gives each one a user. */
export const ROLES = Object.keys(matrix.roles);
export const staffEmail = (role: string) => `${role}@staff.e2e.invalid`;
export const staffState = (role: string) => path.join(here, ".auth", `${role}.json`);

export function staffPassword(): string {
  const password = process.env.E2E_ADMIN_PASSWORD;
  if (!password) throw new Error("E2E_ADMIN_PASSWORD is not set (the one given to the seed)");
  return password;
}

/** Our admin extension screens: every routes/<path>/page.tsx is /app/<path>. */
export function extensionScreens(): string[] {
  const routes = path.join(here, "../../apps/backend/src/admin/routes");
  const found: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) walk(path.join(dir, entry.name));
      else if (entry.name === "page.tsx") found.push("/" + path.relative(routes, dir));
    }
  };
  walk(routes);
  return found.sort();
}
