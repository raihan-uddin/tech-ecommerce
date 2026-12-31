const { MetadataStorage } = require("@medusajs/framework/mikro-orm/core");

MetadataStorage.clear();

// @medusajs/test-utils creates a throwaway DB per run on the server in DATABASE_URL
// (the compose Postgres). It reads the server from DB_* variables.
if (process.env.DATABASE_URL) {
  const url = new URL(process.env.DATABASE_URL);
  process.env.DB_HOST ??= url.hostname;
  process.env.DB_PORT ??= url.port || "5432";
  process.env.DB_USERNAME ??= decodeURIComponent(url.username);
  process.env.DB_PASSWORD ??= decodeURIComponent(url.password);
}

// The audit log refuses TRUNCATE unless the session opts in (audit-log migration). The test
// runner cleans its throwaway DB with TRUNCATE between tests, so test connections opt in.
process.env.PGOPTIONS = "-c technova.audit_allow_truncate=on";

// Tests run on Medusa's in-memory event bus, workflow engine and locking. The Redis URL is kept
// as TEST_REDIS_URL for the tests of our own Redis code (rate-limit-redis.spec.ts).
if (process.env.REDIS_URL) process.env.TEST_REDIS_URL ??= process.env.REDIS_URL;
delete process.env.REDIS_URL;

if (process.env.TEST_TYPE === "integration") {
  require("./helpers/save-in-turn").saveInTurn();
  require("./helpers/no-schedules").noSchedules();
}
