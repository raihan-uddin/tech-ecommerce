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

// Tests run on Medusa's in-memory event bus, workflow engine and locking.
delete process.env.REDIS_URL;
// Seeds read the client from CLIENT; default to tmebd for tests.
process.env.CLIENT ??= "tmebd";
