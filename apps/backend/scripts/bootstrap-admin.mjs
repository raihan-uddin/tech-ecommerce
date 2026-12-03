// Creates the first admin user with the Medusa user CLI (environments.md §4.2, S0 plan #5).
// Reads BOOTSTRAP_ADMIN_EMAIL / BOOTSTRAP_ADMIN_PASSWORD from the environment. Locally, the
// repo-root .env is parsed (never executed) if present. Without both values it warns and
// creates nothing. Remove both values from the env file afterwards.
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

const rootEnv = fileURLToPath(new URL("../../../.env", import.meta.url));
if (existsSync(rootEnv)) process.loadEnvFile(rootEnv); // does not override variables already set

const { BOOTSTRAP_ADMIN_EMAIL: email, BOOTSTRAP_ADMIN_PASSWORD: password } = process.env;
if (!email || !password) {
  console.warn(
    "warning: BOOTSTRAP_ADMIN_EMAIL or BOOTSTRAP_ADMIN_PASSWORD is not set; no admin user created",
  );
  process.exit(0);
}

// The Medusa CLI only takes the password as an argument (visible in the process list while it
// runs); run this once, on a host with no other users, then change the password in the admin.
const run = spawnSync("medusa", ["user", "-e", email, "-p", password], { stdio: "inherit" });
process.exit(run.status ?? 1);
