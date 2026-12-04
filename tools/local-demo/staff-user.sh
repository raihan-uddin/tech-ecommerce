#!/bin/zsh
# Create a staff user with a role in the running local demo, to test what a role sees.
#
#   tools/local-demo/staff-user.sh <email> <role>      e.g. orders@example.com order_manager
#
# Uses the backend's own ways, no SQL: the Medusa user command creates the account, then the
# first admin (BOOTSTRAP_ADMIN_* in .env, an Owner) gives it the role through
# POST /admin/users/:id/role, so the change is checked and written to the activity log like any
# other. The demo must be running (start.sh). Prints the new user's password once.
set -euo pipefail
export PATH=/opt/homebrew/bin:$PATH

ROOT=${0:A:h:h:h}
cd "$ROOT"
[[ $# -eq 2 ]] || { echo "usage: tools/local-demo/staff-user.sh <email> <role>"; exit 1; }
[[ -f .env ]] || { echo "No .env here: run tools/local-demo/setup.sh first."; exit 1; }

node --input-type=module - "$1" "$2" <<'JS'
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";

process.loadEnvFile(".env");
const [email, role] = process.argv.slice(2);
const { PORT = "9000", BOOTSTRAP_ADMIN_EMAIL: admin, BOOTSTRAP_ADMIN_PASSWORD: adminPassword } =
  process.env;
const base = `http://localhost:${PORT}`;

const fail = (message) => {
  console.error(message);
  process.exit(1);
};

async function call(method, path, token, body) {
  const res = await fetch(base + path, {
    method,
    headers: {
      "content-type": "application/json",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  }).catch(() => fail(`No backend on ${base}: start the demo with tools/local-demo/start.sh.`));
  const json = await res.json().catch(() => ({}));
  if (!res.ok) fail(`${method} ${path} answered ${res.status}: ${json.message ?? ""}`);
  return json;
}

if (!admin || !adminPassword) fail("BOOTSTRAP_ADMIN_EMAIL / BOOTSTRAP_ADMIN_PASSWORD missing in .env");
const { token } = await call("POST", "/auth/user/emailpass", null, {
  email: admin,
  password: adminPassword,
});
// Check the role before creating anything.
const { roles } = await call("GET", "/admin/roles", token);
const keys = roles.map((r) => r.key);
if (!keys.includes(role)) fail(`Unknown role "${role}". Roles: ${keys.join(", ")}`);

const find = async () =>
  (await call("GET", `/admin/users?email=${encodeURIComponent(email)}`, token)).users[0];
let user = await find();
let password = null;
if (!user) {
  password = randomBytes(12).toString("base64url");
  // The Medusa command takes the password as an argument: fine on a single-user dev machine.
  const made = spawnSync("pnpm", ["exec", "medusa", "user", "-e", email, "-p", password], {
    cwd: "apps/backend",
    encoding: "utf8",
  });
  user = await find();
  if (!user) fail(`medusa user did not create ${email}:\n${made.stdout}${made.stderr}`);
}
await call("POST", `/admin/users/${user.id}/role`, token, { role });

console.log(`${email} now has the role ${role}.`);
console.log(password ? `Password: ${password}` : "The user already existed: password unchanged.");
console.log(`Sign in at ${base}/app`);
JS
