import { spawn } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";

const repo = join(import.meta.dirname, "../../..");
const clients = readdirSync(join(repo, "clients"), { withFileTypes: true })
  .filter(
    (entry) => entry.isDirectory() && existsSync(join(repo, "clients", entry.name, "client.json")),
  )
  .map((entry) => entry.name)
  .sort();
const client = process.env.CLIENT || clients[0];
if (!client) {
  console.error("No installation folder under clients/");
  process.exit(1);
}

const env = { ...process.env, CLIENT: client };
await run("pnpm", ["--filter", "@technova/tokens", "build"], env);
await run("pnpm", ["exec", "next", "build"], env);
await run("pnpm", ["exec", "playwright", "test"], env);

function run(cmd, args, runEnv) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: "inherit", env: runEnv });
    child.on("exit", (code) =>
      code === 0 ? resolve() : reject(new Error(`${cmd} exited ${code}`)),
    );
  });
}
