import { logger } from "@medusajs/framework/logger";
import { databaseErrorForLog } from "./src/lib/database-error";
import { reportError } from "./src/lib/error-tracking";

/**
 * Loaded once by `medusa start` (server and worker). Error tracking (issue 30): everything
 * Medusa or our code logs at error level (a request that ends in a 5xx, a failed job, subscriber
 * or workflow step) also goes to the error tracker when SENTRY_DSN is set. Expected 4xx answers
 * are logged at info level and are not reported. Only the scrubbed error is sent
 * (src/lib/error-tracking.ts). An error of the database is logged and sent with its code and table
 * only.
 */
export function register() {
  const tags = { app: "backend", mode: process.env.MEDUSA_WORKER_MODE ?? "shared" };
  const logError = logger.error.bind(logger);
  const safe = <T>(e: T) => databaseErrorForLog(e) ?? e;
  logger.error = (messageOrError: string | Error, error?: Error) => {
    messageOrError = safe(messageOrError);
    error = safe(error);
    void reportError(error ?? messageOrError, tags);
    logError(messageOrError, error);
  };
}
