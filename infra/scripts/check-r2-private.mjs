// Checks that an R2 bucket has NO public access: r2.dev URL disabled and no custom domains.
// (R2's S3 endpoint refuses every unsigned request, even for public buckets, so only the
// Cloudflare API can prove a bucket is private.)
//
//   printf '%s' "$TOKEN" | node check-r2-private.mjs <account-id> <bucket> [api-base]
//
// The token (read-only: "Workers R2 Storage Read") comes on stdin, never on the command line.
// Exit 0 = private, 1 = public access found, 2 = could not check.
const [accountId, bucket, base = "https://api.cloudflare.com/client/v4"] = process.argv.slice(2);
if (!accountId || !bucket) {
  console.error("usage: node check-r2-private.mjs <account-id> <bucket> [api-base]");
  process.exit(2);
}
let token = "";
for await (const chunk of process.stdin) token += chunk;
token = token.trim();
if (!token) {
  console.error("no token on stdin");
  process.exit(2);
}

async function get(path) {
  const res = await fetch(`${base}/accounts/${accountId}/r2/buckets/${bucket}${path}`, {
    headers: { Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(10_000),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || body.success === false) {
    throw new Error(`${path}: HTTP ${res.status} ${JSON.stringify(body.errors ?? [])}`);
  }
  return body.result;
}

try {
  const managed = await get("/domains/managed");
  const custom = await get("/domains/custom");
  const domains = (custom?.domains ?? []).map((d) => d.domain);
  const problems = [];
  if (managed?.enabled !== false)
    problems.push(`r2.dev public URL is enabled (${managed?.domain})`);
  if (domains.length) problems.push(`custom domains attached: ${domains.join(", ")}`);
  if (problems.length) {
    console.error(`bucket ${bucket} is PUBLIC: ${problems.join("; ")}`);
    process.exit(1);
  }
  console.log(`bucket ${bucket}: r2.dev disabled, no custom domains`);
} catch (err) {
  console.error(`could not check bucket ${bucket}: ${err.message}`);
  process.exit(2);
}
