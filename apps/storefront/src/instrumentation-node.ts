import { readFileSync } from "node:fs";
import { getHeapStatistics } from "node:v8";
import { startReturnWatch } from "./lib/data/backend-return.ts";
import { startCatalogMemory } from "./lib/data/catalog-memory.ts";
import { loadDroppedTags } from "./lib/data/dropped-tags.ts";
import { storeGet } from "./lib/data/store.ts";
import { walkProductsForSitemap } from "./lib/data/products.ts";
import { serverEnv } from "./lib/env.ts";
import { assertSiteUrl } from "./lib/hosts.ts";
import { startReadLimit } from "./lib/read-limit.ts";
import { site, siteUrl } from "./lib/site.ts";
import { cmsAdminEnabled, cmsRunsJobs, cmsStorageProblem } from "./payload/enabled.ts";

// Production start-up check: SITE_URL must be a client domain or a subdomain of one.
if (process.env.NODE_ENV === "production") {
  try {
    assertSiteUrl(siteUrl(), site.domains);
  } catch (err) {
    // Next.js would keep running and answer every request with 500; exit so the container
    // restarts and the misconfiguration is visible.
    console.error(err);
    process.exit(1);
  }
}

// Evidence for the next restart (issue 1306): how the process ended, with memory against its
// limits. Next.js logs uncaught errors itself and exits with 143 on SIGTERM (its own listeners
// end the process; these only log). A SIGKILL (Docker's stop timeout, the container's memory
// limit) leaves no line at all, so a warning is also logged while memory is high.
const MB = 1024 * 1024;
const heapLimit = getHeapStatistics().heap_size_limit;
/** The container's memory limit (cgroup v2), or null outside a container / when unlimited. */
const containerLimit = (() => {
  try {
    const raw = readFileSync("/sys/fs/cgroup/memory.max", "utf8").trim();
    return raw === "max" ? null : Number(raw);
  } catch {
    return null;
  }
})();

function memory(): string {
  const m = process.memoryUsage();
  const mb = (n: number) => Math.round(n / MB);
  return (
    `rss ${mb(m.rss)} MB${containerLimit ? ` of ${mb(containerLimit)} MB` : ""}, ` +
    `heap ${mb(m.heapUsed)} of ${mb(heapLimit)} MB, external ${mb(m.external)} MB`
  );
}

console.log(`process: started (${memory()})`);
process.on("exit", (code) => console.error(`process: exit code ${code} (${memory()})`));
for (const [signal, code] of [
  ["SIGTERM", 143],
  ["SIGINT", 130],
] as const) {
  process.on(signal, () => {
    console.error(`process: ${signal} received (${memory()})`);
    // Without Next's own listener a listener here would keep the process alive: end it as Node would.
    if (process.listenerCount(signal) === 1) process.exit(code);
  });
}
process.on("uncaughtExceptionMonitor", (err, origin) =>
  console.error(`process: ${origin} (${memory()})`, err),
);
process.on("unhandledRejection", () => console.error(`process: unhandled rejection (${memory()})`));

const HIGH = 0.8;
const CHECK_MS = 10_000;
const QUIET_MS = 5 * 60_000;
let lastWarning = 0;
setInterval(() => {
  const { rss, heapUsed } = process.memoryUsage();
  const high =
    heapUsed > HIGH * heapLimit || (containerLimit !== null && rss > HIGH * containerLimit);
  if (high && Date.now() - lastWarning > QUIET_MS) {
    lastWarning = Date.now();
    console.warn(`process: memory high (${memory()})`);
  }
}, CHECK_MS).unref();

// The mega menu's catalogue, loaded and refreshed outside every request (issue 1455,
// lib/data/catalog-memory.ts). Not while `next build` prerenders: the release build has no backend.
if (process.env.NEXT_PHASE !== "phase-production-build") {
  loadDroppedTags();
  startReadLimit(serverEnv().MEDUSA_BACKEND_URL, () =>
    storeGet("/store/regions", { query: { limit: 1 }, noStore: true }),
  );
  startCatalogMemory(walkProductsForSitemap);
  startReturnWatch();
}

// The CMS container runs scheduled publishes (issue 580): start Payload and its once-a-minute
// queue check now, not at the first visit to the admin, so a restart at night does not hold a
// morning publish back. A failure here is retried by the first admin request.
if (process.env.NEXT_PHASE !== "phase-production-build" && cmsAdminEnabled()) {
  // Only while upgrade-postgres.sh keeps the shop closed; this line shows when it stays so.
  if (!cmsRunsJobs()) console.warn("CMS: PAYLOAD_JOBS=off, scheduled publishing does not run");
  const problem = cmsStorageProblem(process.env);
  if (problem) console.error(`CMS image storage: ${problem}`);
  void (async () => {
    const { getPayload } = await import("payload");
    const { default: config } = await import("@payload-config");
    await getPayload({ config, cron: true });
  })().catch((err: unknown) => console.error("CMS: scheduled publishing not started", err));
}
