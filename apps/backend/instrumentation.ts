import { logger } from "@medusajs/framework/logger";
import { reportError } from "./src/lib/error-tracking";

/**
 * Loaded once by `medusa start` (server and worker). Error tracking (issue 30): everything
 * Medusa or our code logs at error level (a request that ends in a 5xx, a failed job, subscriber
 * or workflow step) also goes to the error tracker when SENTRY_DSN is set. Expected 4xx answers
 * are logged at info level and are not reported. Only the scrubbed error is sent
 * (src/lib/error-tracking.ts).
 */
export function register() {
  const tags = { app: "backend", mode: process.env.MEDUSA_WORKER_MODE ?? "shared" };
  const logError = logger.error.bind(logger);
  logger.error = (messageOrError: string | Error, error?: Error) => {
    void reportError(error ?? messageOrError, tags);
    logError(messageOrError, error);
  };
}
