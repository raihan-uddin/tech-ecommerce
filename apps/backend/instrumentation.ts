import { logger } from "@medusajs/framework/logger";
import { startConnectionWatch } from "./src/lib/connection-wait";
import { safeForLog } from "./src/lib/database-error";
import { redact, reportError } from "./src/lib/error-tracking";

/**
 * Loaded once by `medusa start` (server and worker). Error tracking (issue 30): everything
 * Medusa or our code logs at error level (a request that ends in a 5xx, a failed job, subscriber
 * or workflow step) also goes to the error tracker when SENTRY_DSN is set. Expected 4xx answers
 * are logged at info level and are not reported. Only the scrubbed error is sent
 * (src/lib/error-tracking.ts). An error of the database is logged and sent with its code, table and
 * reason only. A request that waits long for a database connection is logged too
 * (src/lib/connection-wait.ts).
 */
export function register() {
  const tags = { app: "backend", mode: process.env.MEDUSA_WORKER_MODE ?? "shared" };
  const logError = logger.error.bind(logger);
  const logWarning = logger.warn.bind(logger);
  const logInfo = logger.info.bind(logger);
  // Medusa logs the text of a refused request here: it can name a customer's email or number.
  logger.info = (message: string) =>
    logInfo(typeof message === "string" ? redact(safeForLog(message) as string) : message);
  logger.warn = (message: string) => logWarning(safeForLog(message) as string);
  logger.error = (messageOrError: string | Error, error?: Error) => {
    messageOrError = safeForLog(messageOrError);
    error = safeForLog(error) as Error | undefined;
    void reportError(error ?? messageOrError, tags);
    logError(messageOrError, error);
  };
  startConnectionWatch(logger);
}
