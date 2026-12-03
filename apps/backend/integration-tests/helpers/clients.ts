import { execFileSync } from "node:child_process";
import path from "node:path";
import type { SeedClient } from "../../src/lib/seed-store";

/**
 * Every client in clients/, validated by @technova/clients. Loaded in a plain Node process
 * because that package is TypeScript ESM, which Jest's CommonJS runtime cannot import.
 */
export function loadAllClients(): SeedClient[] {
  const code = `import { listClients, loadClient } from "@technova/clients";
process.stdout.write(JSON.stringify(listClients().map((id) => loadClient(id))));`;
  const out = execFileSync(process.execPath, ["--input-type=module", "-e", code], {
    cwd: path.resolve(__dirname, "../.."),
    env: { ...process.env, NODE_OPTIONS: "" },
    encoding: "utf8",
  });
  return JSON.parse(out) as SeedClient[];
}
