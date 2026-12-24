// Tells the shop to drop everything it made from CMS content (issue 586). Run by deploy.sh inside
// the storefront-cms container, which has the address and the secret:
//
//   node --input-type=module - < cms-signal.mjs
//
// The same signed request as after a publish (apps/storefront/src/payload/shop-signal.ts).

import { createHmac } from "node:crypto";

export const TAGS = ["cms:posts", "cms:pages", "cms:menus"];

/** Null when the shop accepted it, else why not. */
export async function signal(env) {
  const { STOREFRONT_INTERNAL_URL: base, CMS_REVALIDATE_SECRET: secret } = env;
  if (!base || !secret) return "STOREFRONT_INTERNAL_URL or CMS_REVALIDATE_SECRET is not set";
  const body = JSON.stringify({ tags: TAGS });
  const timestamp = String(Math.floor(Date.now() / 1000));
  const mac = createHmac("sha256", secret).update(`${timestamp}.${body}`).digest("hex");
  try {
    const res = await fetch(new URL("/api/revalidate", base), {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-revalidate-timestamp": timestamp,
        "x-revalidate-signature": `sha256=${mac}`,
      },
      body,
      signal: AbortSignal.timeout(5000),
    });
    return res.ok ? null : `the shop answered ${res.status}`;
  } catch (err) {
    return err.name;
  }
}

// Run from stdin (`node -`), as deploy.sh does; a test imports the function instead.
if (process.argv[1] === "-") {
  let problem;
  for (let i = 0; i < 4; i++) {
    if (i) await new Promise((resolve) => setTimeout(resolve, 5000));
    problem = await signal(process.env);
    if (problem === null) break;
  }
  if (problem !== null) {
    console.error(`CMS signal: ${problem}`);
    process.exit(1);
  }
}
