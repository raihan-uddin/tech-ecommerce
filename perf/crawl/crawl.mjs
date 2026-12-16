// Sitemap crawl against a LOCAL storefront (issue 1306): the 16 Dec 2026 incident, replayed.
// Never point it at production.
//
//   node perf/crawl/crawl.mjs <urls.json> <storefront url> <mock url> [concurrency=4]
//   PID=<storefront pid> HEALTH_PATH=/api/health (what the container healthcheck fetches)
//   HEALTH_EVERY_MS=15000 (Docker's interval; shorter for more samples)
//
// <urls.json>: [{ "u": "https://<host>/path" }, …] (the live sitemap, in order). Each live path is
// mapped onto the mock catalogue, keeping its kind and order: a product handle → the next mock
// product, /brand/x → the next mock brand, /price-list/x → the next mock category; other paths
// (home, categories, /brands) stay as they are; /bn keeps its prefix. Prints status counts,
// latency percentiles, the healthcheck's results (every 15 s, 5 s timeout, unhealthy after 5
// failures in a row, as in infra/compose.prod.yaml) and the storefront's peak RSS.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const [file, base, mock, conc = "4"] = process.argv.slice(2);
if (!file || !base || !mock) {
  console.error("usage: crawl.mjs <urls.json> <storefront url> <mock url> [concurrency]");
  process.exit(2);
}
for (const u of [base, mock]) {
  if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(u)) {
    console.error(`local URLs only: ${u}`);
    process.exit(2);
  }
}
const healthPath = process.env.HEALTH_PATH ?? "/api/health";
const pid = process.env.PID;

const get = async (path) =>
  (await fetch(`${mock}${path}`, { headers: { "x-publishable-api-key": "pk_mock" } })).json();
const { products } = await get("/store/products?limit=5000&fields=handle");
const { product_categories: cats } = await get("/store/product-categories?limit=500");
const brands = [...new Set(products.map((p) => p.handle.split("-")[0]))];
const OWN = new Set([
  "brand",
  "brands",
  "price-list",
  "campaign",
  "offers",
  "deals",
  "about",
  "contact",
  "faq",
  "stores",
  "help",
  "delivery",
  "warranty",
  "privacy",
  "terms",
  "how-to-buy",
  "track-order",
  "compare",
  "search",
]);
const topHandles = new Set(cats.filter((c) => !c.parent_category_id).map((c) => c.handle));

const n = { p: 0, b: 0, c: 0 };
const pick = (list, k) => list[n[k]++ % list.length];
function mapPath(live) {
  const parts = new URL(live).pathname.split("/").filter(Boolean);
  const bn = parts[0] === "bn";
  const rest = bn ? parts.slice(1) : parts;
  let out = rest;
  let kind = rest.length ? (rest.length > 1 ? "category" : rest[0]) : "home";
  if (rest[0] === "brand" && rest[1]) [out, kind] = [["brand", pick(brands, "b")], "brand"];
  else if (rest[0] === "price-list" && rest[1])
    [out, kind] = [["price-list", pick(cats, "c").handle], "price-list"];
  else if (rest.length === 1 && topHandles.has(rest[0])) kind = "category";
  else if (rest.length === 1 && !OWN.has(rest[0]))
    [out, kind] = [[pick(products, "p").handle], "product"];
  else if (rest.length === 1) kind = "other";
  return { path: `${bn ? "/bn" : ""}/${out.join("/")}`.replace(/\/$/, "") || "/", kind };
}

const rows = JSON.parse(readFileSync(file, "utf8"));
const paths = rows.map((r) => mapPath(r.u));

// Healthcheck, as Docker runs it.
const health = { ok: 0, fail: 0, streak: 0, maxStreak: 0, times: [] };
async function probe() {
  const t = performance.now();
  try {
    const r = await fetch(`${base}${healthPath}`, { signal: AbortSignal.timeout(5000) });
    await r.arrayBuffer();
    if (r.status >= 500) throw new Error(String(r.status));
    health.ok++;
    health.streak = 0;
  } catch {
    health.fail++;
    health.streak++;
    health.maxStreak = Math.max(health.maxStreak, health.streak);
  }
  health.times.push(performance.now() - t);
}
const healthTimer = setInterval(probe, Number(process.env.HEALTH_EVERY_MS ?? 15_000));

let peakRss = 0;
const rssTimer = pid
  ? setInterval(() => {
      try {
        peakRss = Math.max(
          peakRss,
          Number(execFileSync("ps", ["-o", "rss=", "-p", pid]).toString().trim()) / 1024,
        );
      } catch {
        console.log("storefront process is gone");
      }
    }, 1000)
  : null;

const results = [];
let i = 0;
const started = performance.now();
async function worker() {
  while (i < paths.length) {
    const { path, kind } = paths[i++];
    const t = performance.now();
    let status = 0;
    let size = 0;
    try {
      // Cloudflare waits up to 100 s for the origin.
      const r = await fetch(`${base}${path}`, {
        redirect: "manual",
        signal: AbortSignal.timeout(100_000),
      });
      size = (await r.arrayBuffer()).byteLength;
      status = r.status;
    } catch {
      status = 0;
    }
    results.push({ path, kind, status, ms: performance.now() - t, size });
  }
}
await Promise.all(Array.from({ length: Number(conc) }, worker));
clearInterval(healthTimer);
if (rssTimer) clearInterval(rssTimer);

const pct = (a, p) => {
  const s = [...a].sort((x, y) => x - y);
  return s.length ? Math.round(s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))]) : 0;
};
const ms = results.map((r) => r.ms);
const byStatus = {};
for (const r of results) byStatus[r.status] = (byStatus[r.status] ?? 0) + 1;
const byKind = {};
for (const r of results) (byKind[r.kind] ??= []).push(r.ms);
console.log(
  JSON.stringify(
    {
      requests: results.length,
      concurrency: Number(conc),
      seconds: Math.round((performance.now() - started) / 1000),
      status: byStatus,
      errors5xxOrNone: results.filter((r) => r.status === 0 || r.status >= 500).length,
      p50: pct(ms, 50),
      p95: pct(ms, 95),
      max: pct(ms, 100),
      p95ByKind: Object.fromEntries(
        Object.entries(byKind).map(([k, v]) => [k, [v.length, pct(v, 95)]]),
      ),
      health: {
        ok: health.ok,
        fail: health.fail,
        maxFailStreak: health.maxStreak,
        p95: pct(health.times, 95),
        wouldBeUnhealthy: health.maxStreak >= 5,
      },
      peakRssMB: Math.round(peakRss),
      medianHtmlKB: pct(
        results.filter((r) => r.status === 200).map((r) => r.size / 1024),
        50,
      ),
    },
    null,
    1,
  ),
);
